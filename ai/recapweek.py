"""
Generate a commissioner-style recap of the last completed playoff week.

CLI:
  python ai/recapweek.py
  python ai/recapweek.py --week Divisional
  python ai/recapweek.py --facts-only
  python ai/recapweek.py --model openrouter/free
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import requests
from dotenv import load_dotenv
from supabase import Client, create_client

REPO_ROOT = Path(__file__).resolve().parent.parent
WEBSCRAP_DIR = REPO_ROOT / "webscrap"
sys.path.insert(0, str(WEBSCRAP_DIR))

from scoring_helpers import WEEK_INDEX_MAP, get_multiplier, is_bye_team  # noqa: E402

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
MODEL = "google/gemma-4-31b-it:free"

ROUND_NAMES = ["Wildcard", "Divisional", "Conference", "Super Bowl"]
ROUND_FOLDERS = {
    0: "Week_1_WildCard",
    1: "Week_2_Divisional",
    2: "Week_3_Conference",
    3: "Week_4_SuperBowl",
}
WEEK_ALIASES = {
    "wildcard": "Wildcard",
    "wild card": "Wildcard",
    "week 1": "Wildcard",
    "1": "Wildcard",
    "divisional": "Divisional",
    "week 2": "Divisional",
    "2": "Divisional",
    "conference": "Conference",
    "week 3": "Conference",
    "3": "Conference",
    "super bowl": "Super Bowl",
    "superbowl": "Super Bowl",
    "week 4": "Super Bowl",
    "4": "Super Bowl",
}

STYLE_EXAMPLES = """
Example 1:
Greetings fellow owners,

Week 1 is in the books—and Post Season FFL is already delivering exactly what we expect: drama, big swings, and no clear favorites. Yes, we have some early leaders, but this league is far from decided. One lineup, one game, one player can flip everything.

Most matchups came down to the wire, and we saw owners take bold risks—some paid off in a big way, others… not so much. That’s fantasy football.

Week 1 top dogs:
- Texans Defense: 27 points
- Puka Nacua: 29 points
- Josh Allen: 29 points

To the Jakobi Meyers (1.5 points), Stephon Diggs (2 points), Bears Defense (1 point) and Brandon McManus (-1) owners—rough start, but remember: this is a week-to-week league, and redemption is always one lineup away.

Example 2:
Here we go, week two and arguably the most important week of the short season. Players points are worth double except the Seahawks and Broncos. Looks like Nico Collins and George Kittle are out, so unfortunately those owners will receive a 0 for this week. Good luck everyone and after these four games, we should have some clear front runners. Enjoy the games!!!! Points will be updated at 2am when the system runs the box score.

Example 3:
Now that the important stuff is out of the way…

Here we go! Here we go! HERE WE GO!!!

Welcome to Super Bowl Sunday. It’s finally time to settle who put together the best fantasy lineup—and, more importantly, who’s getting paid.

We’ve got five teams fighting for four spots, and while Perfect Timing and Joyce’s Kids currently hold the top two positions, the big question is whether they can hang on or if they’re about to get walked down by the three teams charging from behind.
""".strip()


def load_env() -> None:
    load_dotenv(REPO_ROOT / ".env")


def get_supabase() -> Client:
    url = os.getenv("VITE_SUPABASE_URL") or os.getenv("SUPABASE_URL")
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("VITE_SUPABASE_ANON_KEY")
    )
    if not url or not key:
        raise SystemExit(
            "VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY "
            "(or VITE_SUPABASE_ANON_KEY) must be set in .env"
        )
    return create_client(url, key)


def get_openrouter_key() -> str:
    key = os.getenv("OPENROUTER_API_KEY")
    if not key:
        raise SystemExit("OPENROUTER_API_KEY must be set in .env")
    return key


def pad_week_array(values):
    row = list(values) if isinstance(values, list) else [None, None, None, None]
    while len(row) < 4:
        row.append(None)
    return row[:4]


def parse_roster(players_field):
    value = players_field
    try:
        if isinstance(value, str):
            value = json.loads(value)
            if isinstance(value, str):
                value = json.loads(value)
    except (TypeError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


def display_name(name: str, position: str | None = None, team: str | None = None) -> str:
    if position == "DEF":
        return f"{team or display_name(name)} Defense"
    if position == "SB Winner":
        return f"{team or display_name(name)} Super Bowl win"
    if not name:
        return "Unknown"
    return " ".join(part.capitalize() for part in str(name).split())


def format_points(value) -> str:
    if value is None:
        return "n/a"
    number = float(value)
    if number.is_integer():
        return str(int(number))
    return str(number)


def format_stat_line(stats) -> str:
    if not stats or not isinstance(stats, dict):
        return ""
    if "points_allowed" in stats:
        return (
            f"{stats.get('points_allowed', 0)} points allowed, "
            f"{stats.get('sacks', 0)} sacks, "
            f"{stats.get('interceptions', 0)} INT, "
            f"{stats.get('fumbles_recovered', 0)} fumble recoveries, "
            f"{stats.get('defensive_tds', 0)} defensive TD"
        )

    parts = []
    passing = stats.get("passing") or {}
    if passing:
        parts.append(
            f"{passing.get('passing_completions', 0)}/"
            f"{passing.get('passing_attempts', 0)}, "
            f"{passing.get('passing_yards', 0)} pass yards, "
            f"{passing.get('passing_tds', 0)} pass TD, "
            f"{passing.get('interceptions', 0)} INT"
        )
    rushing = stats.get("rushing") or {}
    if rushing:
        parts.append(
            f"{rushing.get('rushing_attempts', 0)} rushes, "
            f"{rushing.get('rushing_yards', 0)} rush yards, "
            f"{rushing.get('rushing_tds', 0)} rush TD"
        )
    receiving = stats.get("receiving") or {}
    if receiving:
        parts.append(
            f"{receiving.get('receptions', 0)} receptions, "
            f"{receiving.get('receiving_yards', 0)} rec yards, "
            f"{receiving.get('receiving_tds', 0)} rec TD"
        )
    kicking = stats.get("kicking") or {}
    if kicking:
        parts.append(
            f"{kicking.get('fg_made', 0)}/{kicking.get('fg_att', 0)} FG, "
            f"{kicking.get('xp_made', 0)} XP"
        )
    fumbles = stats.get("fumbles") or {}
    if isinstance(fumbles, dict) and fumbles.get("LOST"):
        parts.append(f"{fumbles.get('LOST')} fumbles lost")
    return "; ".join(parts)


def normalize_week_name(raw: str | None) -> str | None:
    if raw is None:
        return None
    key = raw.strip().lower()
    if key in WEEK_ALIASES:
        return WEEK_ALIASES[key]
    mapped = WEEK_INDEX_MAP.get(raw) or WEEK_INDEX_MAP.get(raw.title())
    if mapped is not None:
        return ROUND_NAMES[mapped]
    raise SystemExit(
        f"Unknown week '{raw}'. Use Wildcard, Divisional, Conference, or Super Bowl."
    )


def detect_latest_week(players: list[dict]) -> int:
    highest = -1
    for player in players:
        points = pad_week_array(player.get("points"))
        for index in range(3, -1, -1):
            if points[index] is not None:
                highest = max(highest, index)
                break
    if highest < 0:
        raise SystemExit("No weekly player points found yet. Process a week first.")
    return highest


def find_scraped_games(week_index: int) -> list[dict]:
    folder_name = ROUND_FOLDERS[week_index]
    scraped_root = WEBSCRAP_DIR / "scraped_data"
    games = []
    if not scraped_root.exists():
        return games

    for year_dir in sorted(scraped_root.iterdir(), reverse=True):
        week_dir = year_dir / folder_name
        if not week_dir.is_dir():
            continue
        for path in sorted(week_dir.glob("game_*.json")):
            try:
                data = json.loads(path.read_text())
            except (OSError, json.JSONDecodeError):
                continue
            score = data.get("score") or {}
            if not score or all(str(team).upper() == "TBD" for team in score):
                continue
            games.append(
                {
                    "file": str(path.relative_to(REPO_ROOT)),
                    "score": score,
                    "winner": winner_from_score(score),
                }
            )
        if games:
            break
    return games


def winner_from_score(score: dict) -> str | None:
    if len(score) != 2:
        return None
    teams = list(score.keys())
    first, second = teams[0], teams[1]
    if score[first] > score[second]:
        return first
    if score[second] > score[first]:
        return second
    return None


def infer_games_from_players(players: list[dict], week_index: int) -> list[dict]:
    winners = set()
    losers = set()
    for player in players:
        won = pad_week_array(player.get("won"))[week_index]
        team = player.get("team")
        if not team or won is None:
            continue
        if won is True:
            winners.add(team)
        elif won is False:
            losers.add(team)

    games = []
    if winners:
        games.append(
            {
                "score": None,
                "note": "Winners this round: " + ", ".join(sorted(winners)) + ".",
            }
        )
    if losers:
        games.append(
            {
                "score": None,
                "note": "Eliminated this round: " + ", ".join(sorted(losers)) + ".",
            }
        )
    return games


def owners_for_player(player_id: str, fantasy_teams: list[dict]) -> list[str]:
    owners = []
    for team in fantasy_teams:
        roster = parse_roster(team.get("players"))
        if any(str(value) == str(player_id) for value in roster.values() if value):
            owners.append(team.get("team_name") or team.get("owner_name") or "Unknown")
    return owners


def week_points_for_roster(roster: dict, players_by_id: dict, week_index: int) -> float:
    total = 0.0
    for player_id in roster.values():
        player = players_by_id.get(str(player_id))
        if not player:
            continue
        points = pad_week_array(player.get("points"))[week_index]
        if points is not None:
            total += float(points)
    return total


def build_fact_pack(supabase: Client, week_name: str | None) -> dict:
    players = (
        supabase.table("players")
        .select("id, name, team, position, points, won, stats")
        .execute()
        .data
        or []
    )
    fantasy_teams = (
        supabase.table("fantasy_teams")
        .select("id, owner_name, team_name, players, total_points, rank")
        .execute()
        .data
        or []
    )
    if not players:
        raise SystemExit("No players found in Supabase.")
    if not fantasy_teams:
        raise SystemExit("No fantasy teams found in Supabase.")

    week_index = (
        WEEK_INDEX_MAP[week_name]
        if week_name
        else detect_latest_week(players)
    )
    week_name = ROUND_NAMES[week_index]
    players_by_id = {str(player["id"]): player for player in players}

    games = find_scraped_games(week_index)
    if not games:
        games = infer_games_from_players(players, week_index)

    rostered_ids = set()
    standings = []
    for team in fantasy_teams:
        roster = parse_roster(team.get("players"))
        rostered_ids.update(str(player_id) for player_id in roster.values() if player_id)
        standings.append(
            {
                "rank": team.get("rank"),
                "team_name": team.get("team_name"),
                "owner_name": team.get("owner_name"),
                "total_points": team.get("total_points"),
                "week_points": week_points_for_roster(roster, players_by_id, week_index),
            }
        )
    standings.sort(
        key=lambda row: (
            row["rank"] is None,
            row["rank"] if row["rank"] is not None else 999,
            -(row["total_points"] or 0),
        )
    )

    week_players = []
    for player in players:
        player_id = str(player["id"])
        if player_id not in rostered_ids:
            continue
        points = pad_week_array(player.get("points"))[week_index]
        won = pad_week_array(player.get("won"))[week_index]
        stats = pad_week_array(player.get("stats"))[week_index]
        if points is None and won is None:
            continue
        week_players.append(
            {
                "name": display_name(
                    player.get("name"),
                    player.get("position"),
                    player.get("team"),
                ),
                "team": player.get("team"),
                "position": player.get("position"),
                "points": points,
                "won": won,
                "stat_line": format_stat_line(stats),
                "owners": owners_for_player(player_id, fantasy_teams),
            }
        )

    scored = [row for row in week_players if row["points"] is not None]
    scored.sort(key=lambda row: float(row["points"]), reverse=True)
    top_players = scored[:5]
    bust_players = list(reversed(scored[-5:])) if scored else []

    advanced = sorted(
        {
            row["team"]
            for row in week_players
            if row["won"] is True and row["team"]
        }
    )
    eliminated = sorted(
        {
            row["team"]
            for row in week_players
            if row["won"] is False and row["team"]
        }
    )

    next_round = None
    if week_index < 3:
        next_index = week_index + 1
        remaining_teams = advanced or sorted(
            {player.get("team") for player in players if player.get("team")}
        )
        next_round = {
            "name": ROUND_NAMES[next_index],
            "multipliers": [
                {
                    "team": team,
                    "multiplier": get_multiplier(team, next_index),
                    "bye_seed": is_bye_team(team),
                }
                for team in remaining_teams
            ],
        }

    return {
        "week_name": week_name,
        "week_index": week_index,
        "games": games,
        "standings": standings,
        "week_players": week_players,
        "top_players": top_players,
        "bust_players": bust_players,
        "advanced": advanced,
        "eliminated": eliminated,
        "next_round": next_round,
        "season_complete": week_index == 3,
    }


def facts_to_prompt(facts: dict) -> str:
    lines = [
        f"Round just completed: {facts['week_name']}",
        "",
        "NFL games:",
    ]
    if facts["games"]:
        for game in facts["games"]:
            score = game.get("score")
            if score:
                pretty = ", ".join(f"{team} {points}" for team, points in score.items())
                winner = game.get("winner") or "unknown"
                lines.append(f"- {pretty}. Winner: {winner}")
            else:
                lines.append(f"- {game.get('note')}")
    else:
        lines.append("- No game scores were available.")

    lines.extend(["", "Fantasy standings after this round:"])
    for row in facts["standings"]:
        lines.append(
            f"- #{row['rank']} {row['team_name']} ({row['owner_name']}): "
            f"{format_points(row['total_points'])} total, "
            f"{format_points(row['week_points'])} this week"
        )

    lines.extend(["", "Rostered player results this week:"])
    for row in facts["week_players"]:
        result = (
            "won"
            if row["won"] is True
            else "lost"
            if row["won"] is False
            else "result unknown"
        )
        owners = ", ".join(row["owners"]) if row["owners"] else "unrostered"
        stat = f" | {row['stat_line']}" if row["stat_line"] else ""
        lines.append(
            f"- {row['name']} ({row['team']} {row['position']}): "
            f"{format_points(row['points'])} pts, team {result}, "
            f"owned by {owners}{stat}"
        )

    lines.extend(["", "Top rostered scorers:"])
    for row in facts["top_players"]:
        lines.append(f"- {row['name']}: {format_points(row['points'])} points")

    lines.extend(["", "Lowest rostered scorers:"])
    for row in facts["bust_players"]:
        lines.append(f"- {row['name']}: {format_points(row['points'])} points")

    if facts["advanced"]:
        lines.extend(["", "NFL teams that advanced: " + ", ".join(facts["advanced"])])
    if facts["eliminated"]:
        lines.append("NFL teams eliminated: " + ", ".join(facts["eliminated"]))

    if facts["season_complete"]:
        lines.extend(
            [
                "",
                "The season is over. Name the champion from the standings and wrap the year.",
            ]
        )
    elif facts["next_round"]:
        lines.extend(["", f"Next round: {facts['next_round']['name']}"])
        for row in facts["next_round"]["multipliers"]:
            bye = " (#1 seed / bye)" if row["bye_seed"] else ""
            lines.append(f"- {row['team']}: {row['multiplier']}x points{bye}")

    return "\n".join(lines)


def openrouter_chat(api_key: str, messages: list[dict], model: str = MODEL) -> dict:
    last_error = None
    for attempt in range(1, 3):
        response = requests.post(
            url=OPENROUTER_URL,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            data=json.dumps(
                {
                    "model": model,
                    "messages": messages,
                    "reasoning": {"enabled": True},
                }
            ),
            timeout=180,
        )
        try:
            payload = response.json()
        except ValueError as exc:
            raise SystemExit(
                f"OpenRouter returned non-JSON ({response.status_code}): {response.text[:500]}"
            ) from exc

        if response.status_code == 429:
            wait_seconds = 20 * attempt
            print(
                f"OpenRouter rate-limited the free model. Retrying in {wait_seconds}s "
                f"(attempt {attempt}/2)...",
                file=sys.stderr,
            )
            last_error = payload
            time.sleep(wait_seconds)
            continue

        if response.status_code >= 400:
            raise SystemExit(f"OpenRouter error {response.status_code}: {payload}")

        choices = payload.get("choices") or []
        if not choices:
            raise SystemExit(f"OpenRouter returned no choices: {payload}")
        message = choices[0].get("message") or {}
        if not message.get("content"):
            raise SystemExit(f"OpenRouter returned an empty recap: {payload}")
        return message

    raise SystemExit(f"OpenRouter error 429: {last_error}")


def clean_recap(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if cleaned.lower().startswith("text"):
            cleaned = cleaned[4:]
        cleaned = cleaned.strip()
    return cleaned.strip()


def generate_recap(api_key: str, facts: dict, model: str = MODEL) -> str:
    fact_pack = facts_to_prompt(facts)
    first_prompt = f"""
You are the commissioner of Post Season FFL, a short NFL playoff fantasy league.
Write a recap of the week that just finished. Aim for a few short paragraphs, similar in length to the sample notes below. Do not collapse it into a one-line scoreboard.

Voice:
- Funny, informative, and human-written
- Casual commissioner talking to fellow owners
- Uneven rhythm, contractions, a little trash talk
- No AI filler, no hashtags, no title like "Commissioner's Notes"
- Do not mention that you are an AI or that this was generated

Use only the facts below. Do not invent scores, injuries, player stats, or standings.
If a final score is missing, talk about the winner without making up a score.
Keep every player on the correct NFL team. Do not lump Patriots players into Seahawks praise, or vice versa.
Write as the commissioner, not as one of the fantasy owners. Mention the top three teams in the final standings.
Open like the sample notes: greet the owners, then get into the week.
Use a short top-dogs list for the best scorers, then a line for the duds.
Never mention missing files, box-score files, data sources, or that you lack information.
If the season is over, wrap the year and name the champion. Do not talk about next week, drafting, or setting lineups.
Do not say a team was held to zero unless every one of their players actually scored zero.

Match the tone of these real commissioner notes:
{STYLE_EXAMPLES}

Facts:
{fact_pack}
""".strip()

    first = openrouter_chat(
        api_key,
        [{"role": "user", "content": first_prompt}],
        model=model,
    )

    second_prompt = (
        "Read that recap again. Rewrite it so it sounds like a real commissioner typed it "
        "in one sitting. Keep the facts exactly the same. Keep a few short paragraphs, "
        "like the sample notes. Do not shrink it into a stat dump. "
        "Fix any player who was put on the wrong NFL team. "
        "Write as the commissioner, not as a fantasy owner. "
        "Remove any mention of missing files, data sources, or unavailable scores. "
        "If the season is over, do not mention next week or drafting. "
        "Return only the final note text, with paragraph breaks."
    )
    second = openrouter_chat(
        api_key,
        [
            {"role": "user", "content": first_prompt},
            {
                "role": "assistant",
                "content": first.get("content"),
                "reasoning_details": first.get("reasoning_details"),
            },
            {"role": "user", "content": second_prompt},
        ],
        model=model,
    )
    return clean_recap(second.get("content") or first.get("content") or "")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate a commissioner recap for the last completed playoff week"
    )
    parser.add_argument(
        "--week",
        type=str,
        default=None,
        help="Wildcard, Divisional, Conference, or Super Bowl. Defaults to the latest week with points.",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=MODEL,
        help=f"OpenRouter model slug. Defaults to {MODEL}.",
    )
    parser.add_argument(
        "--facts-only",
        action="store_true",
        help="Print the fact pack and skip the OpenRouter call.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    load_env()
    week_name = normalize_week_name(args.week)
    supabase = get_supabase()

    facts = build_fact_pack(supabase, week_name)
    if args.facts_only:
        print(facts_to_prompt(facts))
        return 0

    api_key = get_openrouter_key()
    print(
        f"Generating recap for {facts['week_name']} with {args.model}...",
        file=sys.stderr,
        flush=True,
    )
    recap = generate_recap(api_key, facts, model=args.model)
    print(recap)
    return 0


if __name__ == "__main__":
    sys.exit(main())
