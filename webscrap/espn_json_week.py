#!/usr/bin/env python3
"""
Fetch NFL week games from ESPN's unofficial JSON APIs and map each game into
the existing game_*.json schema (score / players / defense).

Does not call process_game_data or touch the Selenium scrapers.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from typing import Any

import requests

SCOREBOARD_URL = (
    "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard"
)
SUMMARY_URL = (
    "https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary"
)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}


def fetch_json(url: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    response = requests.get(url, params=params, headers=HEADERS, timeout=30)
    response.raise_for_status()
    return response.json()


def team_nickname(team: dict[str, Any] | None) -> str:
    if not team:
        return "Unknown"
    return (
        team.get("shortDisplayName")
        or team.get("name")
        or team.get("abbreviation")
        or "Unknown"
    )


def parse_number(value: Any) -> int | float | str:
    if value is None:
        return 0
    if isinstance(value, (int, float)):
        return value
    text = str(value).strip().replace(",", "")
    if text in ("", "--", "-"):
        return 0
    try:
        return int(text)
    except ValueError:
        try:
            return float(text)
        except ValueError:
            return text


def parse_slash(value: Any) -> tuple[int, int]:
    text = str(value or "0/0")
    if "/" not in text:
        n = int(parse_number(text) or 0)
        return n, n
    left, right = text.split("/", 1)
    return int(parse_number(left) or 0), int(parse_number(right) or 0)


def parse_dash_first(value: Any) -> int:
    text = str(value or "0")
    if "-" in text:
        text = text.split("-", 1)[0]
    return int(parse_number(text) or 0)


def zip_stat_map(keys: list[str], values: list[Any]) -> dict[str, Any]:
    return {key: values[i] if i < len(values) else None for i, key in enumerate(keys)}


def ensure_player(
    players: dict[str, Any], name: str, team: str
) -> dict[str, Any]:
    if name not in players:
        players[name] = {"team": team, "position": None, "stats": {}}
    elif not players[name].get("team"):
        players[name]["team"] = team
    return players[name]


def determine_position(stats: dict[str, Any]) -> str:
    if "passing" in stats:
        return "QB"
    if "kicking" in stats:
        return "K"
    if "rushing" in stats and "receiving" in stats:
        rush_att = stats["rushing"].get("rushing_attempts", 0) or 0
        receptions = stats["receiving"].get("receptions", 0) or 0
        return "RB" if rush_att >= receptions else "WR"
    if "rushing" in stats:
        return "RB"
    if "receiving" in stats:
        return "WR"
    return "FLEX"


def map_passing(raw: dict[str, Any]) -> dict[str, Any]:
    comps, atts = parse_slash(raw.get("completions/passingAttempts"))
    return {
        "passing_completions": comps,
        "passing_attempts": atts,
        "passing_yards": int(parse_number(raw.get("passingYards")) or 0),
        "passing_tds": int(parse_number(raw.get("passingTouchdowns")) or 0),
        "interceptions": int(parse_number(raw.get("interceptions")) or 0),
        "sacks": parse_dash_first(raw.get("sacks-sackYardsLost")),
    }


def map_rushing(raw: dict[str, Any]) -> dict[str, Any]:
    return {
        "rushing_attempts": int(parse_number(raw.get("rushingAttempts")) or 0),
        "rushing_yards": int(parse_number(raw.get("rushingYards")) or 0),
        "rushing_tds": int(parse_number(raw.get("rushingTouchdowns")) or 0),
    }


def map_receiving(raw: dict[str, Any]) -> dict[str, Any]:
    return {
        "receptions": int(parse_number(raw.get("receptions")) or 0),
        "receiving_yards": int(parse_number(raw.get("receivingYards")) or 0),
        "receiving_tds": int(parse_number(raw.get("receivingTouchdowns")) or 0),
    }


def map_fumbles(raw: dict[str, Any]) -> dict[str, Any]:
    return {
        "LOST": int(parse_number(raw.get("fumblesLost")) or 0),
        "REC": int(parse_number(raw.get("fumblesRecovered")) or 0),
    }


def map_kicking_aggregates(raw: dict[str, Any]) -> dict[str, Any]:
    fg_made, fg_att = parse_slash(raw.get("fieldGoalsMade/fieldGoalAttempts"))
    xp_made, _xp_att = parse_slash(raw.get("extraPointsMade/extraPointAttempts"))
    return {
        "fg_made": fg_made,
        "fg_att": fg_att,
        "xp_made": xp_made,
        "field_goals": [],
    }


CATEGORY_MAPPERS = {
    "passing": map_passing,
    "rushing": map_rushing,
    "receiving": map_receiving,
    "fumbles": map_fumbles,
    "kicking": map_kicking_aggregates,
}


def team_stat_value(team_box: dict[str, Any], name: str) -> Any:
    for stat in team_box.get("statistics") or []:
        if stat.get("name") == name:
            return stat.get("displayValue")
    return None


def extract_field_goals_from_drives(summary: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse drive plays into {kicker_hint, distance, made}."""
    results: list[dict[str, Any]] = []
    drives = summary.get("drives") or {}
    play_lists: list[list[dict[str, Any]]] = []
    if isinstance(drives, dict):
        for key in ("previous", "current"):
            for drive in drives.get(key) or []:
                play_lists.append(drive.get("plays") or [])
    elif isinstance(drives, list):
        for drive in drives:
            play_lists.append(drive.get("plays") or [])

    # e.g. "N.Folk 44 yard field goal is GOOD"
    pattern = re.compile(
        r"([A-Za-z.\-']+(?:\s+[A-Za-z.\-']+)*)\s+(\d+)\s*yard field goal is\s+"
        r"(GOOD|BLOCKED|NO GOOD|MISSED)",
        re.IGNORECASE,
    )

    for plays in play_lists:
        for play in plays:
            text = play.get("text") or ""
            type_text = ((play.get("type") or {}).get("text") or "")
            if "field goal" not in text.lower() and "Field Goal" not in type_text:
                continue
            match = pattern.search(text)
            if not match:
                continue
            kicker_hint, distance_s, result = match.groups()
            made = result.upper() == "GOOD"
            results.append(
                {
                    "kicker_hint": kicker_hint.strip(),
                    "distance": int(distance_s),
                    "made": made,
                }
            )
    return results


def match_kicker_name(hint: str, kickers: list[str]) -> str | None:
    """Match 'N.Folk' or 'Nick Folk' to a full kicker display name."""
    hint_clean = hint.strip()
    if not kickers:
        return None
    for name in kickers:
        if name.lower() == hint_clean.lower():
            return name

    # Initial.last → match last name, optionally first initial
    if "." in hint_clean:
        parts = hint_clean.split(".")
        last = parts[-1].strip().lower()
        initial = parts[0].strip().lower()[:1] if parts[0].strip() else ""
        candidates = []
        for name in kickers:
            tokens = name.split()
            if not tokens:
                continue
            if tokens[-1].lower().rstrip(".") == last:
                if not initial or tokens[0].lower().startswith(initial):
                    candidates.append(name)
        if len(candidates) == 1:
            return candidates[0]
        if candidates:
            return candidates[0]

    # Last-token fallback
    last = hint_clean.split()[-1].lower()
    matches = [n for n in kickers if n.split()[-1].lower() == last]
    if matches:
        return matches[0]
    return None


def attach_field_goals(
    players: dict[str, Any], fg_attempts: list[dict[str, Any]]
) -> None:
    kickers = [
        name
        for name, info in players.items()
        if "kicking" in info.get("stats", {})
    ]
    for attempt in fg_attempts:
        kicker = match_kicker_name(attempt["kicker_hint"], kickers)
        if not kicker:
            # Create placeholder only if unique last-name match fails entirely
            continue
        kicking = players[kicker]["stats"].setdefault(
            "kicking",
            {"fg_made": 0, "fg_att": 0, "xp_made": 0, "field_goals": []},
        )
        kicking.setdefault("field_goals", []).append(
            {"distance": attempt["distance"], "made": attempt["made"]}
        )


def build_defense(
    team_a: str,
    team_b: str,
    score: dict[str, int],
    team_boxes_by_name: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    defense = {
        team_a: {
            "points_allowed": int(score.get(team_b, 0)),
            "sacks": 0,
            "interceptions": 0,
            "fumbles_recovered": 0,
            "defensive_tds": 0,
        },
        team_b: {
            "points_allowed": int(score.get(team_a, 0)),
            "sacks": 0,
            "interceptions": 0,
            "fumbles_recovered": 0,
            "defensive_tds": 0,
        },
    }

    fumbles_lost = {team_a: 0, team_b: 0}
    sacks_taken = {team_a: 0, team_b: 0}
    ints_thrown = {team_a: 0, team_b: 0}
    for team in (team_a, team_b):
        box = team_boxes_by_name.get(team, {})
        # Team box "sacksYardsLost" / "interceptions" are offense values taken/thrown.
        sacks_taken[team] = parse_dash_first(team_stat_value(box, "sacksYardsLost"))
        ints_thrown[team] = int(parse_number(team_stat_value(box, "interceptions")) or 0)
        defense[team]["defensive_tds"] = int(
            parse_number(team_stat_value(box, "defensiveTouchdowns")) or 0
        )
        fumbles_lost[team] = int(
            parse_number(team_stat_value(box, "fumblesLost")) or 0
        )

    # Seed defense from opponent offense sacks-taken / INTs thrown (same idea as the
    # HTML scraper using offense lines when defense tables were ambiguous).
    defense[team_a]["sacks"] = sacks_taken[team_b]
    defense[team_b]["sacks"] = sacks_taken[team_a]
    defense[team_a]["interceptions"] = ints_thrown[team_b]
    defense[team_b]["interceptions"] = ints_thrown[team_a]
    defense[team_a]["fumbles_recovered"] = fumbles_lost[team_b]
    defense[team_b]["fumbles_recovered"] = fumbles_lost[team_a]

    return defense


def qb_totals(players: dict[str, Any], team: str) -> tuple[int, int]:
    ints = 0
    sacks = 0
    for info in players.values():
        if info.get("team") != team:
            continue
        passing = info.get("stats", {}).get("passing")
        if not passing:
            continue
        ints += int(passing.get("interceptions", 0) or 0)
        sacks += int(passing.get("sacks", 0) or 0)
    return ints, sacks


def validate_and_fix_defense_stats(
    game: dict[str, Any], team1: str, team2: str
) -> None:
    """
    Cross-check defense INTs/sacks against opposing QB totals.
    If the seed mapping looks flipped, swap defense bags (keep points_allowed).
    Mirrors scrape_game.validate_and_fix_defense_stats.
    """
    team1_qb_ints, team1_qb_sacks = qb_totals(game["players"], team1)
    team2_qb_ints, team2_qb_sacks = qb_totals(game["players"], team2)

    team1_def_ints = game["defense"][team1].get("interceptions", 0)
    team2_def_ints = game["defense"][team2].get("interceptions", 0)
    team1_def_sacks = game["defense"][team1].get("sacks", 0)
    team2_def_sacks = game["defense"][team2].get("sacks", 0)

    ints_mismatch = (
        team1_def_ints != team2_qb_ints or team2_def_ints != team1_qb_ints
    )
    sacks_mismatch = (
        team1_def_sacks != team2_qb_sacks or team2_def_sacks != team1_qb_sacks
    )
    qbs_same_ints = team1_qb_ints == team2_qb_ints
    should_swap = ints_mismatch or (qbs_same_ints and sacks_mismatch)

    if not should_swap:
        return

    if ints_mismatch:
        print("⚠️  Defense INTs don't match QB stats - swapping defense stats")
    else:
        print(
            f"⚠️  Both QBs have {team1_qb_ints} INTs (same), but defense sacks "
            "don't match QB stats - swapping defense stats"
        )
    print(
        f"   {team1} QB INT/sacks {team1_qb_ints}/{team1_qb_sacks} "
        f"def INT/sacks {team1_def_ints}/{team1_def_sacks}"
    )
    print(
        f"   {team2} QB INT/sacks {team2_qb_ints}/{team2_qb_sacks} "
        f"def INT/sacks {team2_def_ints}/{team2_def_sacks}"
    )

    team1_pa = game["defense"][team1]["points_allowed"]
    team2_pa = game["defense"][team2]["points_allowed"]
    game["defense"][team1], game["defense"][team2] = (
        game["defense"][team2].copy(),
        game["defense"][team1].copy(),
    )
    game["defense"][team1]["points_allowed"] = team1_pa
    game["defense"][team2]["points_allowed"] = team2_pa
    print(f"✅ Swapped defense stats (points_allowed kept)")
    print(f"   {team1}: {game['defense'][team1]}")
    print(f"   {team2}: {game['defense'][team2]}")


def summary_to_game(summary: dict[str, Any]) -> dict[str, Any]:
    boxscore = summary.get("boxscore") or {}
    header = summary.get("header") or {}
    competitions = header.get("competitions") or []
    competitors = competitions[0].get("competitors") if competitions else []

    score: dict[str, int] = {}
    nicknames: list[str] = []
    for competitor in competitors:
        nick = team_nickname(competitor.get("team"))
        nicknames.append(nick)
        score[nick] = int(parse_number(competitor.get("score")) or 0)

    # Prefer boxscore team order if header missing
    player_groups = boxscore.get("players") or []
    if len(nicknames) < 2 and len(player_groups) >= 2:
        nicknames = [team_nickname(g.get("team")) for g in player_groups[:2]]
        for nick in nicknames:
            score.setdefault(nick, 0)

    if len(nicknames) < 2:
        raise ValueError("Could not determine two teams from summary JSON")

    team_a, team_b = nicknames[0], nicknames[1]

    # If header used full names somehow, prefer shortDisplayName from boxscore players
    box_nicks = [team_nickname(g.get("team")) for g in player_groups]
    if len(box_nicks) >= 2:
        # Rebuild score keyed by boxscore nicknames when they differ
        remapped: dict[str, int] = {}
        for competitor in competitors:
            nick = team_nickname(competitor.get("team"))
            # Match by abbreviation if needed
            abbr = (competitor.get("team") or {}).get("abbreviation")
            matched = None
            for group in player_groups:
                t = group.get("team") or {}
                if team_nickname(t) == nick or t.get("abbreviation") == abbr:
                    matched = team_nickname(t)
                    break
            remapped[matched or nick] = int(parse_number(competitor.get("score")) or 0)
        if len(remapped) == 2:
            score = remapped
            team_a, team_b = list(remapped.keys())[0], list(remapped.keys())[1]

    players: dict[str, Any] = {}
    for group in player_groups:
        team = team_nickname(group.get("team"))
        for category in group.get("statistics") or []:
            cat_name = category.get("name")
            mapper = CATEGORY_MAPPERS.get(cat_name)
            if not mapper:
                continue
            keys = category.get("keys") or []
            for athlete in category.get("athletes") or []:
                name = (athlete.get("athlete") or {}).get("displayName")
                if not name:
                    continue
                raw = zip_stat_map(keys, athlete.get("stats") or [])
                mapped = mapper(raw)
                player = ensure_player(players, name, team)
                existing = player["stats"].get(cat_name, {})
                player["stats"][cat_name] = {**existing, **mapped}

    attach_field_goals(players, extract_field_goals_from_drives(summary))

    for info in players.values():
        if info.get("position") is None:
            info["position"] = determine_position(info.get("stats", {}))

    team_boxes_by_name = {
        team_nickname(t.get("team")): t for t in (boxscore.get("teams") or [])
    }
    defense = build_defense(team_a, team_b, score, team_boxes_by_name)
    game = {"score": score, "players": players, "defense": defense}
    # Second pass: if offense-taken seeding still looks flipped vs QB lines, swap.
    validate_and_fix_defense_stats(game, team_a, team_b)
    return game


def list_scoreboard_events(
    year: int, seasontype: int, week: int
) -> list[dict[str, Any]]:
    data = fetch_json(
        SCOREBOARD_URL,
        params={"year": year, "seasontype": seasontype, "week": week},
    )
    events = []
    for event in data.get("events") or []:
        competition = (event.get("competitions") or [{}])[0]
        competitors = competition.get("competitors") or []
        teams = {}
        for competitor in competitors:
            nick = team_nickname(competitor.get("team"))
            teams[competitor.get("homeAway", "?")] = {
                "name": nick,
                "score": int(parse_number(competitor.get("score")) or 0),
            }
        status = ((event.get("status") or {}).get("type") or {}).get("name")
        events.append(
            {
                "id": str(event.get("id")),
                "shortName": event.get("shortName"),
                "name": event.get("name"),
                "status": status,
                "teams": teams,
            }
        )
    return events


def write_game(game: dict[str, Any], out_dir: str, event_id: str) -> str:
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f"game_{event_id}.json")
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(game, handle, indent=2)
    return path


def print_proof(event_id: str, game: dict[str, Any], path: str) -> None:
    score = game.get("score", {})
    players = game.get("players", {})
    defense = game.get("defense", {})
    print(f"\n=== PROOF event {event_id} → {path} ===")
    print(f"score: {score}")
    print(f"players: {len(players)}")

    qb = next(
        (
            (name, info)
            for name, info in players.items()
            if info.get("position") == "QB" and "passing" in info.get("stats", {})
        ),
        None,
    )
    if qb:
        name, info = qb
        p = info["stats"]["passing"]
        print(
            f"sample QB {name} ({info['team']}): "
            f"{p.get('passing_yards')} yds, {p.get('passing_tds')} TD, "
            f"{p.get('interceptions')} INT, {p.get('sacks')} sacks"
        )

    kicker = next(
        (
            (name, info)
            for name, info in players.items()
            if "kicking" in info.get("stats", {})
        ),
        None,
    )
    if kicker:
        name, info = kicker
        k = info["stats"]["kicking"]
        print(
            f"sample K {name} ({info['team']}): "
            f"FG {k.get('fg_made')}/{k.get('fg_att')}, XP {k.get('xp_made')}, "
            f"field_goals={k.get('field_goals')}"
        )

    for team, d_stats in defense.items():
        qb_ints, qb_sacks = qb_totals(players, team)
        opp = next(t for t in defense if t != team)
        opp_ints, opp_sacks = qb_totals(players, opp)
        print(
            f"defense {team}: INT {d_stats['interceptions']} "
            f"(opp QB INT {opp_ints}), sacks {d_stats['sacks']} "
            f"(opp QB sacks {opp_sacks}), FR {d_stats['fumbles_recovered']}, "
            f"TD {d_stats['defensive_tds']}, PA {d_stats['points_allowed']}"
        )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch ESPN NFL scoreboard/summary JSON into game_*.json schema"
    )
    parser.add_argument("week", nargs="?", type=int, default=3)
    parser.add_argument("year", nargs="?", type=int, default=2026)
    parser.add_argument("seasontype", nargs="?", type=int, default=2)
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Only process the first N scoreboard events",
    )
    parser.add_argument(
        "--event",
        type=str,
        default=None,
        help="Process a single event id (skips other scoreboard events)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    week, year, seasontype = args.week, args.year, args.seasontype

    print(
        f"Fetching scoreboard year={year} seasontype={seasontype} week={week} ..."
    )
    events = list_scoreboard_events(year, seasontype, week)
    print(f"Found {len(events)} events")
    for event in events:
        home = event["teams"].get("home", {})
        away = event["teams"].get("away", {})
        print(
            f"  {event['id']}  {event['shortName']}  {event['status']}  "
            f"{away.get('name')} {away.get('score')} @ "
            f"{home.get('name')} {home.get('score')}"
        )

    if args.event:
        selected_ids = [args.event]
    else:
        selected_ids = [e["id"] for e in events]
        if args.limit is not None:
            selected_ids = selected_ids[: max(0, args.limit)]

    if not selected_ids:
        print("No events selected.")
        return 1

    out_dir = os.path.join(
        os.path.dirname(os.path.abspath(__file__)),
        "scraped_data",
        "json_probe",
        str(year),
        f"week_{week}_st{seasontype}",
    )

    for event_id in selected_ids:
        print(f"\nFetching summary event={event_id} ...")
        summary = fetch_json(SUMMARY_URL, params={"event": event_id})
        game = summary_to_game(summary)
        path = write_game(game, out_dir, event_id)
        print_proof(event_id, game, path)

    print(f"\nDone. Wrote {len(selected_ids)} file(s) under {out_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
