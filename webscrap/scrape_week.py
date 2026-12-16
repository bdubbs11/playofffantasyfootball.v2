"""
Fetch a week of NFL games via ESPN JSON APIs and write game_*.json files,
then optionally process them into Supabase.

CLI:
  python scrape_week.py [week] [year] [season_type]
  python scrape_week.py 2 2025 3 --from-date 20260114 --to-date 20260120
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import subprocess
import sys

from espn_json_week import (
    SUMMARY_URL,
    discover_week_events,
    event_is_tbd,
    fetch_json,
    summary_to_game,
    write_game,
)


def get_expected_game_count(season_type: int, week: int) -> int:
    """Get expected number of games based on season type and week"""
    if season_type == 3:  # Playoffs
        # Playoffs: Wild Card (6), Divisional (4), Conference (2), Super Bowl (1)
        # Note: On ESPN, week 4 = Pro Bowl (skip), week 5 = Super Bowl
        if week == 1:
            return 6  # Wild Card
        elif week == 2:
            return 4  # Divisional
        elif week == 3:
            return 2  # Conference Championships
        elif week == 5:
            return 1  # Super Bowl (week 5 on ESPN, but logically week 4 for us)
        elif week == 4:
            return 0  # Pro Bowl - skip this week
        else:
            return 1
    else:  # Regular season
        if week == 18:
            return 16
        else:
            return 16


def validate_game_count(event_ids: list, season_type: int, week: int):
    """Sanity check: compare collected events with expected number"""
    expected = get_expected_game_count(season_type, week)
    actual = len(event_ids)

    print(f"\n📊 Game Count Validation:")
    print(f"   Expected: ~{expected} games")
    print(f"   Found: {actual} games")

    if actual > expected + 2:
        print(f"   ⚠️  WARNING: Found {actual} games, expected ~{expected}")
        print(f"   This might indicate duplicate or incorrect events were captured.")
        return False
    elif actual < expected - 2:
        print(f"   ⚠️  WARNING: Found {actual} games, expected ~{expected}")
        print(f"   Some games might be missing.")
        return False
    else:
        print(f"   ✅ Game count looks reasonable")
        return True


def get_playoff_week_name(week: int):
    """Return a human-readable name for playoff weeks"""
    if week == 1:
        return "WildCard"
    elif week == 2:
        return "Divisional"
    elif week == 3:
        return "Conference"
    elif week == 5:
        return "SuperBowl"  # Week 5 on ESPN is Super Bowl (logically week 4 for us)
    else:
        return f"Week_{week}"


def get_week_folder(year: int, week: int, season_type: int):
    """Return path to folder for this week"""
    base_folder = "scraped_data"
    if season_type == 3:  # Playoffs
        if week == 5:
            folder = os.path.join(base_folder, str(year), "Week_4_SuperBowl")
        else:
            week_name = get_playoff_week_name(week)
            folder = os.path.join(base_folder, str(year), f"Week_{week}_{week_name}")
    else:  # Regular season
        folder = os.path.join(base_folder, str(year), f"Week_{week}_Regular")

    os.makedirs(folder, exist_ok=True)
    return folder


def process_all_games_in_folder(folder_path: str, week: int, season_type: int):
    """Process all game JSON files in a folder using process_game_data.py"""
    # Fantasy scoring weeks are playoff rounds only.
    if season_type != 3:
        print(
            "⚠️  Skipping process_game_data "
            f"(seasontype={season_type} is not playoffs)"
        )
        return

    week_name_map = {
        1: "Wildcard",
        2: "Divisional",
        3: "Conference",
        5: "SuperBowl",  # Week 5 on ESPN = Super Bowl
    }

    if week not in week_name_map:
        print(f"⚠️  No week name mapping for week {week} (skipping process_game_data)")
        return

    week_name = week_name_map[week]

    game_files = sorted(glob.glob(os.path.join(folder_path, "game_*.json")))

    if not game_files:
        print(f"⚠️  No game files found in {folder_path}")
        return

    # Skip leftover TBD placeholder JSON from earlier bad scrapes
    usable_files = []
    for game_file in game_files:
        try:
            with open(game_file, encoding="utf-8") as handle:
                data = json.load(handle)
            score = data.get("score") or {}
            players = data.get("players") or {}
            if not players and (
                not score or all(str(k).upper() == "TBD" for k in score)
            ):
                print(f"⚠️  Skipping TBD/empty file {os.path.basename(game_file)}")
                continue
            usable_files.append(game_file)
        except Exception:
            usable_files.append(game_file)

    if not usable_files:
        print(f"⚠️  No usable game files found in {folder_path}")
        return

    print(f"\n🔄 Processing {len(usable_files)} game files...")

    for game_file in usable_files:
        print(f"\n{'='*60}")
        print(f"Processing: {os.path.basename(game_file)}")
        result = subprocess.run(
            [sys.executable, "process_game_data.py", game_file, week_name],
            cwd=os.path.dirname(os.path.abspath(__file__)),
        )

        if result.returncode == 0:
            print(f"✅ Successfully processed {os.path.basename(game_file)}")
        else:
            print(f"❌ Error processing {os.path.basename(game_file)}")

    print(f"\n✅ Finished processing all games for {week_name}")


def fetch_and_write_games(event_ids: list[str], year: int, week: int, season_type: int):
    """Fetch ESPN summary JSON for each event and write game_*.json files."""
    folder = get_week_folder(year, week, season_type)
    print(f"Saving game JSON to folder: {folder}")

    written = 0
    for event_id in event_ids:
        print(f"\nFetching summary event={event_id} ...")
        summary = fetch_json(SUMMARY_URL, params={"event": event_id})
        game = summary_to_game(summary)
        players = game.get("players") or {}
        score = game.get("score") or {}
        # Skip empty TBD shells (no real boxscore)
        if not players and (
            not score
            or all(str(k).upper() == "TBD" for k in score.keys())
        ):
            print(f"  ⚠️  Skipping empty/TBD game {event_id} (no players)")
            continue
        path = write_game(game, folder, event_id)
        written += 1
        print(f"  → {path}  score={score}  players={len(players)}")

    if written == 0:
        print("\n⚠️  No usable games written; skipping process_game_data.")
        return

    print(f"\n{'='*60}")
    print("📊 Starting automatic game processing...")
    process_all_games_in_folder(folder, week, season_type)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch ESPN NFL week games into game_*.json (with playoff date fallback)"
    )
    parser.add_argument("week", nargs="?", type=int, default=1)
    parser.add_argument("year", nargs="?", type=int, default=2025)
    parser.add_argument("seasontype", nargs="?", type=int, default=3)
    parser.add_argument(
        "--from-date",
        type=str,
        default=None,
        help="Force discovery via dates=YYYYMMDD from this day (with --to-date)",
    )
    parser.add_argument(
        "--to-date",
        type=str,
        default=None,
        help="Force discovery via dates=YYYYMMDD through this day (with --from-date)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    week, year, season_type = args.week, args.year, args.seasontype

    if week == 4 and season_type == 3:
        print("⚠️  Week 4 is Pro Bowl - skipping. Use week 5 for Super Bowl.")
        return 0

    try:
        events, source = discover_week_events(
            year,
            season_type,
            week,
            from_date=args.from_date,
            to_date=args.to_date,
        )
    except ValueError as exc:
        print(f"❌ {exc}")
        return 1

    # Drop any remaining TBD placeholders before scrape
    usable = [e for e in events if not event_is_tbd(e)]
    event_ids = [e["id"] for e in usable]

    print(f"\nDiscovery source: {source}")
    print(f"Found {len(event_ids)} usable games (from {len(events)} discovered).")

    validate_game_count(event_ids, season_type, week)

    if usable:
        print(f"\n📋 Games:")
        for i, event in enumerate(usable, 1):
            home = event["teams"].get("home", {})
            away = event["teams"].get("away", {})
            print(
                f"   {i}. {event['id']}  {event['shortName']}  {event['status']}  "
                f"{away.get('name')} {away.get('score')} @ "
                f"{home.get('name')} {home.get('score')}"
            )

    if not event_ids:
        print("No usable events found; nothing to scrape.")
        return 1

    fetch_and_write_games(event_ids, year, week, season_type)
    return 0


if __name__ == "__main__":
    sys.exit(main())
