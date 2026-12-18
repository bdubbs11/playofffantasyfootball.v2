# webscrap/process_game_data.py
import json
import os
import sys
import re
from pathlib import Path
from dotenv import load_dotenv
from supabase import create_client, Client
from scoring_helpers import (
    calculate_fantasy_points,
    calculate_defense_points,
    calculate_sb_winner_points,
    calculate_team_totals_and_ranks,
    get_multiplier,
    is_bye_team,
    normalize_team_name,
    WEEK_INDEX_MAP
)

# Load environment variables from parent directory
env_path = Path(__file__).parent.parent / '.env'
load_dotenv(dotenv_path=env_path)

# Initialize Supabase client
# Prefer service role key for server-side automation (GitHub Actions)
# Fall back to anon key for local development
supabase_url = os.getenv("VITE_SUPABASE_URL") or os.getenv("SUPABASE_URL")
supabase_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("VITE_SUPABASE_ANON_KEY")

# Note: Service role key bypasses RLS and is for trusted server-side execution
# Anon key is for client-side use with RLS restrictions

if not supabase_url or not supabase_key:
    print("Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or VITE_SUPABASE_ANON_KEY) must be set")
    print(f"Looking for .env at: {env_path}")
    sys.exit(1)

supabase: Client = create_client(supabase_url, supabase_key)

# Note: WEEK_INDEX_MAP is imported from scoring_helpers

# Canonical name mappings - same as JavaScript
# Maps any variant to the canonical database name
CANONICAL_NAME_MAPPINGS = {
    # Suffix variations
    'brian thomas': 'brian thomas jr',
    'travis etienne': 'travis etienne jr',
    'luther burden iii': 'luther burden',
    'luther burden': 'luther burden',
    
    # Dot/period variations
    'a.j. brown': 'aj brown',
    'aj brown': 'aj brown',
    'c.j. stroud': 'cj stroud',
    'cj stroud': 'cj stroud',
    
    # Existing mappings
    'jsn': 'jaxon smith-njigba',
    'cmc': 'christian mccaffrey',
    'andres borregales': 'andy borregales',
}

def create_matchable_name(name):
    """Create matchable name (strips suffixes and dots for comparison)"""
    if not name:
        return ''
    
    matchable = name.lower().strip()
    
    # Strip periods from initials
    matchable = matchable.replace('.', '')
    
    # Strip common suffixes for matching
    matchable = re.sub(r'\s+(jr|sr|iii|ii|iv|v)$', '', matchable, flags=re.IGNORECASE)
    
    # Normalize spaces and hyphens
    matchable = matchable.replace('-', ' ').replace('  ', ' ').strip()
    
    return matchable

def normalize_player_name(name):
    """Normalize player name for matching and get canonical name"""
    if not name:
        return ''
    
    lower_name = name.lower().strip()
    
    # Check canonical mappings first
    if lower_name in CANONICAL_NAME_MAPPINGS:
        return CANONICAL_NAME_MAPPINGS[lower_name]
    
    # Create matchable version and check if it maps to canonical
    matchable = create_matchable_name(name)
    if matchable in CANONICAL_NAME_MAPPINGS:
        return CANONICAL_NAME_MAPPINGS[matchable]
    
    # For storage, use matchable version
    return matchable

# Note: calculate_fantasy_points and calculate_defense_points are imported from scoring_helpers

def determine_winner(score, teams):
    """Determine which team won based on score"""
    if len(teams) != 2:
        return None
    
    team1, team2 = teams[0], teams[1]
    score1 = score.get(team1, 0)
    score2 = score.get(team2, 0)
    
    if score1 > score2:
        return team1
    elif score2 > score1:
        return team2
    return None  # Tie

def pad_week_array(values):
    """Keep the four playoff rounds aligned with points and won."""
    row = list(values) if isinstance(values, list) else [None, None, None, None]
    while len(row) < 4:
        row.append(None)
    return row

def week_arrays(player):
    return (
        pad_week_array(player.get('points')),
        pad_week_array(player.get('won')),
        pad_week_array(player.get('stats')),
    )

def save_player_week(player_id, points, won, stats):
    supabase.table('players').update({
        'points': points,
        'won': won,
        'stats': stats,
    }).eq('id', player_id).execute()

def skill_matches(players):
    return [
        player for player in players
        if player.get('position') not in ('DEF', 'SB Winner')
    ]

def choose_skill_player(matches, team_name):
    team_norm = normalize_player_name(team_name)
    for player in matches:
        if normalize_player_name(player.get('team', '')) == team_norm:
            return player
    return matches[0]

def process_game_file(game_file_path, week_name):
    """
    Process a single game JSON file and update database
    """
    print(f"\n{'='*60}")
    print(f"📄 Processing: {game_file_path}")
    print(f"📅 Week: {week_name}")
    print(f"{'='*60}")
    
    # Read game JSON
    if not os.path.exists(game_file_path):
        print(f"❌ Error: File not found: {game_file_path}")
        return False
    
    with open(game_file_path, 'r') as f:
        game_data = json.load(f)
    
    # Get week index (0=Wildcard, 1=Divisional, 2=Conference, 3=Super Bowl)
    week_index = WEEK_INDEX_MAP.get(week_name, None)
    if week_index is None:
        print(f"❌ Error: Invalid week name '{week_name}'. Must be one of: {list(WEEK_INDEX_MAP.keys())}")
        return False
    
    print(f"📊 Week Index: {week_index}")
    
    # Get all players from database
    try:
        response = supabase.table('players').select('id, name, points, won, stats, team, position').execute()
        all_players = response.data
        print(f"✅ Loaded {len(all_players)} players from database")
    except Exception as e:
        print(f"❌ Error loading players from database: {e}")
        return False
    
    # Create normalized name map for quick lookup.
    # Defense and Super Bowl rows share a team nickname, so box-score matching skips them.
    player_map = {}
    for player in all_players:
        if player.get('position') in ('DEF', 'SB Winner'):
            continue
        normalized = normalize_player_name(player['name'])
        if normalized:
            if normalized not in player_map:
                player_map[normalized] = []
            player_map[normalized].append(player)
    
    # Determine winner
    teams = list(game_data['score'].keys())
    winner = determine_winner(game_data['score'], teams)
    print(f"🏆 Winner: {winner}")
    print(f"📊 Score: {game_data['score']}")
    
    updated_count = 0
    
    # Process each player in the game
    print(f"\n📈 Processing {len(game_data['players'])} players...")
    for player_name, player_data in game_data['players'].items():
        normalized_name = normalize_player_name(player_name)
        
        # Match skill players only. A team nickname must not update a DEF or SB Winner row.
        matched_players = skill_matches(player_map.get(normalized_name, []))
        
        if not matched_players:
            for db_player in all_players:
                if db_player.get('position') in ('DEF', 'SB Winner'):
                    continue
                if normalize_player_name(db_player['name']) == normalized_name:
                    matched_players = [db_player]
                    break
        
        if not matched_players:
            print(f"⚠️  Player not found in database: {player_name} (normalized: {normalized_name})")
            continue
        
        matched_player = choose_skill_player(matched_players, player_data.get('team', ''))
        
        # Calculate BASE fantasy points (before multiplier)
        stats = player_data.get('stats', {})
        # Use position from database (authoritative source) for scoring calculations
        player_position = matched_player.get('position', '')
        base_points = calculate_fantasy_points(stats, player_position)
        
        current_points, current_won, current_stats = week_arrays(matched_player)
        
        # Get multiplier based on team (bye team or not)
        player_team = player_data.get('team', '')
        multiplier = get_multiplier(player_team, week_index, current_points, current_won)
        
        # Apply multiplier to base points
        final_points = base_points * multiplier
        
        # Check if player's team won
        won = player_team == winner if winner else None
        
        # Update the specific week index
        current_points[week_index] = float(final_points) if final_points else None
        current_won[week_index] = won
        current_stats[week_index] = stats
        
        try:
            save_player_week(matched_player['id'], current_points, current_won, current_stats)
            matched_player['points'] = current_points
            matched_player['won'] = current_won
            matched_player['stats'] = current_stats
            
            won_str = "✅" if won else "❌" if won is False else "❓"
            print(f"✅ Updated {player_name}: {base_points} (base) × {multiplier} = {final_points} pts {won_str} (DB: {matched_player['name']})")
            updated_count += 1
        except Exception as e:
            print(f"❌ Error updating {player_name}: {e}")
    
    # Handle players in database who are on teams in this game but didn't play.
    # Super Bowl rows get a win/loss every round and points only in the Super Bowl.
    print(f"\n🔍 Checking for players who didn't play...")
    teams_in_game = [normalize_player_name(team) for team in teams]
    played_player_names = {normalize_player_name(pname) for pname in game_data['players'].keys()}
    
    for db_player in all_players:
        position = db_player.get('position')
        if position == 'DEF':
            continue

        db_team_normalized = normalize_player_name(db_player.get('team', ''))
        if db_team_normalized not in teams_in_game:
            continue

        if position == 'SB Winner':
            current_points, current_won, current_stats = week_arrays(db_player)
            player_team = db_player.get('team', '')
            won = player_team == winner if winner else None

            if week_index == 3:
                if won:
                    sb_points = calculate_sb_winner_points(winner) if winner else None
                    current_points[week_index] = float(sb_points) if sb_points else None
                else:
                    current_points[week_index] = 0.0

            current_won[week_index] = won
            current_stats[week_index] = None

            try:
                save_player_week(db_player['id'], current_points, current_won, current_stats)
                db_player['points'] = current_points
                db_player['won'] = current_won
                db_player['stats'] = current_stats

                won_str = "✅" if won else "❌" if won is False else "❓"
                if week_index == 3:
                    print(f"✅ Updated sbWinner {db_player['name']} ({player_team}): {current_points[week_index]} pts {won_str}")
                else:
                    print(f"⚠️  Updated sbWinner {db_player['name']} ({player_team}): won={won_str} (no points until Super Bowl)")
                updated_count += 1
            except Exception as e:
                print(f"❌ Error updating sbWinner {db_player['name']}: {e}")
            continue

        db_name_normalized = normalize_player_name(db_player['name'])
        if db_name_normalized in played_player_names:
            continue

        current_points, current_won, current_stats = week_arrays(db_player)
        player_team = db_player.get('team', '')
        multiplier = get_multiplier(player_team, week_index, current_points, current_won)
        current_points[week_index] = 0.0
        won = player_team == winner if winner else None
        current_won[week_index] = won
        current_stats[week_index] = None

        try:
            save_player_week(db_player['id'], current_points, current_won, current_stats)
            db_player['points'] = current_points
            db_player['won'] = current_won
            db_player['stats'] = current_stats

            won_str = "✅" if won else "❌" if won is False else "❓"
            print(f"⚠️  Set {db_player['name']} ({player_team}) to 0 pts {won_str} (didn't play)")
            updated_count += 1
        except Exception as e:
            print(f"❌ Error updating {db_player['name']}: {e}")
    
    # Process defense stats. Defense rows are scored as defense even if a
    # fantasy team also picked that NFL team to win the Super Bowl.
    print(f"\n🛡️  Processing defense stats...")
    for team_name, defense_stats in game_data.get('defense', {}).items():
        normalized_team = normalize_player_name(team_name)
        found = False
        for db_player in all_players:
            if db_player.get('position') != 'DEF':
                continue
            if normalize_player_name(db_player.get('team', '')) != normalized_team:
                continue

            base_def_points = calculate_defense_points(defense_stats)
            current_points, current_won, current_stats = week_arrays(db_player)
            multiplier = get_multiplier(team_name, week_index, current_points, current_won)
            final_def_points = base_def_points * multiplier
            won = team_name == winner if winner else None

            current_points[week_index] = float(final_def_points) if final_def_points else None
            current_won[week_index] = won
            current_stats[week_index] = defense_stats

            try:
                save_player_week(db_player['id'], current_points, current_won, current_stats)
                db_player['points'] = current_points
                db_player['won'] = current_won
                db_player['stats'] = current_stats

                won_str = "✅" if won else "❌" if won is False else "❓"
                print(f"✅ Updated {team_name} Defense: {base_def_points} (base) × {multiplier} = {final_def_points} pts {won_str}")
                updated_count += 1
                found = True
            except Exception as e:
                print(f"❌ Error updating {team_name} Defense: {e}")
        
        if not found:
            print(f"⚠️  Defense not found in database: {team_name}")
    
    # After all player points are updated, calculate and update fantasy team totals and ranks
    calculate_team_totals_and_ranks(supabase)
    
    print(f"\n{'='*60}")
    print(f"✅ Processing complete! Updated {updated_count} players")
    print(f"{'='*60}\n")
    return True

def main():
    """Main entry point"""
    if len(sys.argv) < 3:
        print("Usage: python process_game_data.py <game_json_file> <week_name>")
        print("\nWeek names: Wildcard, Divisional, Conference, Super Bowl")
        print("\nExample:")
        print("  python process_game_data.py scraped_data/2025/Week_17_Regular/game_401772825.json Wildcard")
        sys.exit(1)
    
    game_file = sys.argv[1]
    week_name = sys.argv[2]
    
    success = process_game_file(game_file, week_name)
    sys.exit(0 if success else 1)

if __name__ == "__main__":
    main()

