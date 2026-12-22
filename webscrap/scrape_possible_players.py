#!/usr/bin/env python3
"""
Fill possible_players from each playoff team's ESPN roster.

Run from the repo root:
  python webscrap/scrape_possible_players.py

The team list comes from src/components/teamSeeds.jsx. A team that is no longer
on that list is removed from the catalog. Skill players are refreshed from the
current roster. Defense and Super Bowl rows are kept for teams that remain, and
created for teams that are newly listed.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

from espn_json_week import SCOREBOARD_URL, fetch_json, team_nickname
from process_game_data import normalize_player_name

SEEDS_PATH = REPO_ROOT / "src" / "components" / "teamSeeds.jsx"
TEAMS_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams"
ROSTER_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/{team_id}/roster"

# Week 15 of the 2026 regular season is the week every current playoff team played.
SCOREBOARD_YEAR = 2026
SCOREBOARD_WEEK = 15
SCOREBOARD_SEASON_TYPE = 2

SKILL_POSITIONS = {
    "QB": "QB",
    "RB": "RB",
    "WR": "WR",
    "TE": "TE",
    "PK": "K",
    "K": "K",
}
ROSTER_GROUPS = {"offense", "specialTeam", "injuredReserveOrOut"}
TEAM_ROLES = ("DEF", "SB Winner")


def load_listed_teams() -> list[str]:
    text = SEEDS_PATH.read_text()
    teams = re.findall(r'"([^"]+)":\s*\d+', text)
    if len(teams) < 2:
        raise SystemExit(f"Could not read team names from {SEEDS_PATH}")
    return teams


def scoreboard_team_ids() -> dict[str, str]:
    data = fetch_json(
        SCOREBOARD_URL,
        params={
            "year": SCOREBOARD_YEAR,
            "seasontype": SCOREBOARD_SEASON_TYPE,
            "week": SCOREBOARD_WEEK,
        },
    )
    found: dict[str, str] = {}
    for event in data.get("events") or []:
        competition = (event.get("competitions") or [{}])[0]
        for competitor in competition.get("competitors") or []:
            team = competitor.get("team") or {}
            nickname = team_nickname(team)
            team_id = team.get("id")
            if nickname and team_id:
                found[nickname] = str(team_id)
    return found


def league_team_ids() -> dict[str, str]:
    data = fetch_json(TEAMS_URL)
    found: dict[str, str] = {}
    leagues = ((data.get("sports") or [{}])[0].get("leagues") or [{}])
    for item in leagues[0].get("teams") or []:
        team = item.get("team") or {}
        nickname = team_nickname(team)
        team_id = team.get("id")
        if nickname and team_id:
            found[nickname] = str(team_id)
    return found


def team_ids_for(listed: list[str]) -> dict[str, str]:
    found = scoreboard_team_ids()
    missing = [team for team in listed if team not in found]
    if missing:
        found.update(league_team_ids())
    still_missing = [team for team in listed if team not in found]
    if still_missing:
        raise SystemExit("No ESPN team id for: " + ", ".join(still_missing))
    return {team: found[team] for team in listed}


def roster_skill_players(team: str, team_id: str) -> list[dict[str, str]]:
    data = fetch_json(ROSTER_URL.format(team_id=team_id))
    players: dict[str, dict[str, str]] = {}
    for group in data.get("athletes") or []:
        if group.get("position") not in ROSTER_GROUPS:
            continue
        for item in group.get("items") or []:
            abbreviation = ((item.get("position") or {}).get("abbreviation") or "").upper()
            position = SKILL_POSITIONS.get(abbreviation)
            athlete_id = item.get("id")
            display_name = item.get("displayName") or item.get("fullName")
            if not position or not athlete_id or not display_name:
                continue
            headshot = (item.get("headshot") or {}).get("href")
            players[str(athlete_id)] = {
                "name": normalize_player_name(display_name),
                "team": team,
                "position": position,
                "espn_athlete_id": str(athlete_id),
                "headshot_url": headshot,
            }
    return list(players.values())


def fetch_catalog(supabase) -> list[dict]:
    rows: list[dict] = []
    start = 0
    page = 1000
    while True:
        result = (
            supabase.table("possible_players")
            .select("id, name, team, position, espn_athlete_id")
            .range(start, start + page - 1)
            .execute()
        )
        batch = result.data or []
        rows.extend(batch)
        if len(batch) < page:
            return rows
        start += page


def main() -> None:
    load_dotenv(REPO_ROOT / ".env")
    supabase_url = os.getenv("VITE_SUPABASE_URL") or os.getenv("SUPABASE_URL")
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not supabase_url or not service_key:
        raise SystemExit("SUPABASE_SERVICE_ROLE_KEY and VITE_SUPABASE_URL must be set")

    listed = load_listed_teams()
    listed_keys = {team.lower() for team in listed}
    ids = team_ids_for(listed)

    rosters: dict[str, list[dict[str, str]]] = {}
    for team in listed:
        players = roster_skill_players(team, ids[team])
        positions = {player["position"] for player in players}
        if "QB" not in positions or "K" not in positions:
            raise SystemExit(f"{team} roster is missing a quarterback or a kicker")
        rosters[team] = players
        counts = {position: 0 for position in ("QB", "RB", "WR", "TE", "K")}
        for player in players:
            counts[player["position"]] += 1
        print(
            f"{team}: "
            + ", ".join(f"{position} {counts[position]}" for position in counts)
        )

    supabase = create_client(supabase_url, service_key)
    existing = fetch_catalog(supabase)

    removed_teams = sorted({
        row["team"]
        for row in existing
        if (row.get("team") or "").lower() not in listed_keys
    })
    for row in existing:
        if (row.get("team") or "").lower() not in listed_keys:
            supabase.table("possible_players").delete().eq("id", row["id"]).execute()
    if removed_teams:
        print("Removed teams: " + ", ".join(removed_teams))
    else:
        print("Removed teams: none")

    existing = fetch_catalog(supabase)
    for team in listed:
        present_roles = {
            row.get("position")
            for row in existing
            if (row.get("team") or "").lower() == team.lower()
        }
        for role in TEAM_ROLES:
            if role not in present_roles:
                supabase.table("possible_players").insert({
                    "name": team.lower(),
                    "team": team,
                    "position": role,
                }).execute()

    existing = fetch_catalog(supabase)
    by_athlete = {
        row["espn_athlete_id"]: row
        for row in existing
        if row.get("espn_athlete_id")
    }
    by_identity = {
        (
            (row.get("name") or "").lower(),
            (row.get("team") or "").lower(),
            row.get("position"),
        ): row
        for row in existing
    }

    desired_ids = set()
    for team in listed:
        for player in rosters[team]:
            desired_ids.add(player["espn_athlete_id"])
            current = by_athlete.get(player["espn_athlete_id"]) or by_identity.get(
                (player["name"].lower(), player["team"].lower(), player["position"])
            )
            if current:
                supabase.table("possible_players").update(player).eq("id", current["id"]).execute()
            else:
                supabase.table("possible_players").insert(player).execute()

    for row in fetch_catalog(supabase):
        if row.get("position") in TEAM_ROLES:
            continue
        if (row.get("team") or "").lower() not in listed_keys:
            continue
        athlete_id = row.get("espn_athlete_id")
        if athlete_id in desired_ids:
            continue
        supabase.table("possible_players").delete().eq("id", row["id"]).execute()

    print(f"Saved skill players for {len(listed)} teams.")


if __name__ == "__main__":
    main()
