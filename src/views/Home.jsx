import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import TeamRow, { ROSTER_SLOTS, ROUNDS, standingsGridColumns, ImageWithFallback, skillHeadshot } from '../components/TeamRow';
import { supabase } from '../lib/supabase';

function Home(){
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [currentRound, setCurrentRound] = useState({ name: 'Wildcard', week: 1 });
  const [timeUntilReveal, setTimeUntilReveal] = useState(null);
  const [canViewTeams, setCanViewTeams] = useState(false);

  // Set reveal date: Friday, January 9th, 2026 at 8pm EST
  const REVEAL_DATE = new Date('2026-01-09T18:30:00-05:00'); // EST timezone

  useEffect(() => {
    checkRevealTime();
    const interval = setInterval(checkRevealTime, 1000); // Update every second
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (canViewTeams) {
      fetchTeams();
    }
  }, [canViewTeams]);

  const checkRevealTime = () => {
    const now = new Date();
    const timeDiff = REVEAL_DATE - now;
    
    if (timeDiff <= 0) {
      setCanViewTeams(true);
      setTimeUntilReveal(null);
    } else {
      setCanViewTeams(false);
      // Calculate time remaining
      const days = Math.floor(timeDiff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((timeDiff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((timeDiff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((timeDiff % (1000 * 60)) / 1000);
      setTimeUntilReveal({ days, hours, minutes, seconds });
    }
  };

  const fetchTeams = async () => {
    try {
      // 1. Fetch all fantasy teams
      const { data: fantasyTeams, error: teamsError } = await supabase
        .from('fantasy_teams')
        .select('*');

      if (teamsError) throw teamsError;

      if (!fantasyTeams || fantasyTeams.length === 0) {
        setTeams([]);
        setLoading(false);
        return;
      }

      // 2. Extract all unique player IDs from all teams
      const allPlayerIds = new Set();
      fantasyTeams.forEach(team => {
        try {
          // Parse the double-encoded JSON string (may need to parse twice)
          let playersJson = team.players;
          if (typeof playersJson === 'string') {
            playersJson = JSON.parse(playersJson);
            // If it's still a string, parse again
            if (typeof playersJson === 'string') {
              playersJson = JSON.parse(playersJson);
            }
          }
          const playerIds = Object.values(playersJson);
          playerIds.forEach(id => {
            if (id) allPlayerIds.add(id);
          });
        } catch (e) {
          console.error('Error parsing players JSON:', e, team.players);
        }
      });

      // 3. Fetch all players by IDs (include points and won fields)
      const { data: players, error: playersError } = await supabase
        .from('players')
        .select('id, name, team, position, points, won, possible_players(headshot_url)')
        .in('id', Array.from(allPlayerIds));

      if (playersError) throw playersError;

      // 4. Determine current round by checking players' points arrays
      let highestRoundIndex = -1;
      players?.forEach(player => {
        const pointsArray = player.points || [];
        // Check from highest round (Super Bowl = 3) down to lowest (Wildcard = 0)
        for (let i = 3; i >= 0; i--) {
          if (pointsArray[i] !== null && pointsArray[i] !== undefined) {
            if (i > highestRoundIndex) {
              highestRoundIndex = i;
            }
            break; // Found the highest round for this player, move to next
          }
        }
      });

      // Map round index to round name and week number
      const roundMap = [
        { name: 'Wildcard', week: 1 },
        { name: 'Divisional', week: 2 },
        { name: 'Conference', week: 3 },
        { name: 'Super Bowl', week: 4 }
      ];

      // Default to Wildcard if no data found, otherwise use the highest round found
      const round = highestRoundIndex >= 0 
        ? roundMap[highestRoundIndex] 
        : roundMap[0];
      
      setCurrentRound(round);

      // 5. Create a map of player ID to full player object (including points)
      const playerMap = {};
      players?.forEach(player => {
        playerMap[player.id] = player;
      });

      // 6. Transform fantasy teams to match TeamRow format
      const transformedTeams = fantasyTeams.map(team => {
        try {
          // Parse the double-encoded JSON (may need to parse twice)
          let playersJson = team.players;
          if (typeof playersJson === 'string') {
            playersJson = JSON.parse(playersJson);
            // If it's still a string, parse again
            if (typeof playersJson === 'string') {
              playersJson = JSON.parse(playersJson);
            }
          }
          
          // Helper to get player data (name, points, and won status for each round)
          const getPlayerData = (playerId) => {
            const player = playerMap[playerId];
            if (!player) {
              return {
                id: null,
                name: 'Unknown',
                nflTeam: '',
                position: '',
                headshotUrl: null,
                points: {
                  wildcard: 0,
                  divisional: 0,
                  conference: 0,
                  superBowl: 0
                },
                won: {
                  wildcard: null,
                  divisional: null,
                  conference: null,
                  superBowl: null
                },
                isEliminated: false
              };
            }
            
            // Parse points array: [wildcard, divisional, conference, superBowl]
            const pointsArray = player.points || [];
            // Parse won array: [wildcard, divisional, conference, superBowl]
            const wonArray = player.won || [];
            
            // Check if player is eliminated (any round is false)
            const isEliminated = wonArray.some(won => won === false);
            
            return {
              id: player.id,
              name: player.name || 'Unknown',
              nflTeam: player.team || '',
              position: player.position || '',
              headshotUrl: player.possible_players?.headshot_url || null,
              points: {
                wildcard: pointsArray[0] !== null && pointsArray[0] !== undefined ? parseFloat(pointsArray[0]) : null,
                divisional: pointsArray[1] !== null && pointsArray[1] !== undefined ? parseFloat(pointsArray[1]) : null,
                conference: pointsArray[2] !== null && pointsArray[2] !== undefined ? parseFloat(pointsArray[2]) : null,
                superBowl: pointsArray[3] !== null && pointsArray[3] !== undefined ? parseFloat(pointsArray[3]) : null
              },
              won: {
                wildcard: wonArray[0] !== undefined ? wonArray[0] : null,
                divisional: wonArray[1] !== undefined ? wonArray[1] : null,
                conference: wonArray[2] !== undefined ? wonArray[2] : null,
                superBowl: wonArray[3] !== undefined ? wonArray[3] : null
              },
              isEliminated
            };
          };

          return {
            ownerName: team.owner_name || '',
            teamName: team.team_name || '',
            totalPoints: parseFloat(team.total_points) || 0,
            qb1: getPlayerData(playersJson.qb1),
            qb2: getPlayerData(playersJson.qb2),
            wr: getPlayerData(playersJson.wr),
            rb: getPlayerData(playersJson.rb),
            te: getPlayerData(playersJson.te),
            flex1: getPlayerData(playersJson.flex1),
            flex2: getPlayerData(playersJson.flex2),
            flex3: getPlayerData(playersJson.flex3),
            flex4: getPlayerData(playersJson.flex4),
            k: getPlayerData(playersJson.kicker),
            def: getPlayerData(playersJson.def),
            sbWinner: getPlayerData(playersJson.sbWinner),
          };
        } catch (e) {
          console.error('Error transforming team:', e, team);
          return null;
        }
      }).filter(team => team !== null);

      // 7. Sort teams by total points (descending) and assign ranks
      transformedTeams.sort((a, b) => b.totalPoints - a.totalPoints);
      transformedTeams.forEach((team, index) => {
        team.rank = index + 1;
      });

      setTeams(transformedTeams);
    } catch (error) {
      console.error('Error fetching teams:', error);
      setTeams([]);
    } finally {
      setLoading(false);
    }
  };

  // Helper function to capitalize names for display
  const capitalizeName = (name) => {
    if (!name) return '';
    return name
      .split(' ')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');
  };

  const playerTotal = (player) => (
    [player?.points?.wildcard, player?.points?.divisional, player?.points?.conference, player?.points?.superBowl]
      .filter(value => value !== null && value !== undefined)
      .reduce((sum, value) => sum + value, 0)
  );

  const formatScore = (value) => (
    value !== null && value !== undefined ? value : '-'
  );

  const MobilePlayerRow = ({ player, label }) => {
    const name = capitalizeName(player?.name) || 'Unknown';
    const row = (
      <div className={`grid grid-cols-[2.4rem_2.6rem_minmax(0,1fr)_repeat(5,minmax(1.6rem,2.1rem))] items-center gap-x-1 px-1 py-1.5 ${player?.isEliminated ? 'bg-black' : ''}`}>
        <div className="text-[0.65rem] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
        <ImageWithFallback
          name={player?.name}
          src={skillHeadshot(player)}
          alt={name}
          className="h-10 w-10 object-contain object-top"
        />
        <div className="min-w-0 truncate text-sm font-semibold text-white">{name}</div>
        {ROUNDS.map(round => (
          <div key={round.key} className="text-center text-xs tabular-nums text-slate-300" title={round.title}>
            {formatScore(player?.points?.[round.key])}
          </div>
        ))}
        <div className="text-center text-xs font-semibold tabular-nums text-emerald-400">
          {playerTotal(player)}
        </div>
      </div>
    );

    if (!player?.id) return row;
    return (
      <Link to={`/players/${player.id}`} className="block hover:bg-slate-700/40">
        {row}
      </Link>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-screen">
      <div className="w-full px-3">
        <div className="flex flex-col items-center justify-center mt-10 mb-6">
          <h1 className="text-4xl font-bold mb-2 text-white">Postseason Fantasy Football</h1>
          {canViewTeams && (
            <p className="text-lg text-white">{currentRound.name} Round : Week {currentRound.week}</p>
          )}
        </div>

        {!canViewTeams ? (
          <div className="flex flex-col items-center justify-center min-h-[60vh] text-white">
            <h2 className="text-3xl font-bold mb-6 text-center">Teams will be revealed on</h2>
            <p className="text-xl mb-8 text-center">Friday, January 9th, 2026 at 6:30 PM EST</p>
            {timeUntilReveal && (
              <div className="grid grid-cols-4 gap-4 text-center max-w-md w-full">
                <div className="bg-slate-700 rounded-lg p-4">
                  <div className="text-4xl font-bold text-sky-400">{timeUntilReveal.days}</div>
                  <div className="text-sm text-slate-300 mt-2">Days</div>
                </div>
                <div className="bg-slate-700 rounded-lg p-4">
                  <div className="text-4xl font-bold text-sky-400">{timeUntilReveal.hours}</div>
                  <div className="text-sm text-slate-300 mt-2">Hours</div>
                </div>
                <div className="bg-slate-700 rounded-lg p-4">
                  <div className="text-4xl font-bold text-sky-400">{timeUntilReveal.minutes}</div>
                  <div className="text-sm text-slate-300 mt-2">Minutes</div>
                </div>
                <div className="bg-slate-700 rounded-lg p-4">
                  <div className="text-4xl font-bold text-sky-400">{timeUntilReveal.seconds}</div>
                  <div className="text-sm text-slate-300 mt-2">Seconds</div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Desktop: full-width roster rows. The page scrolls vertically between teams. */}
            <div className="hidden w-full xl:block">
              <div
                className="mb-2 grid w-full items-end gap-x-0.5 text-slate-300"
                style={{ gridTemplateColumns: standingsGridColumns }}
              >
                <div className="px-1.5 text-center text-sm font-normal text-slate-400">Team</div>
                {ROSTER_SLOTS.map(slot => (
                  <div key={slot.key} className="min-w-0 px-0.5 text-center text-sm font-normal text-slate-400" title={slot.label}>
                    {slot.label}
                  </div>
                ))}
              </div>
              {loading ? (
                <div className="py-8 text-center text-white">Loading teams...</div>
              ) : teams.length > 0 ? (
                teams.map((team) => (
                  <TeamRow key={team.rank} team={team} />
                ))
              ) : (
                <div className="py-8 text-center text-white">No teams found. Be the first to submit a team!</div>
              )}
            </div>

            {/* Narrower windows: stacked player rows */}
            <div className="space-y-4 xl:hidden">
              {loading ? (
                <div className="text-white text-center py-8">Loading teams...</div>
              ) : teams.length > 0 ? (
                teams.map((team) => (
                  <div key={team.rank} className="overflow-hidden rounded-lg border border-slate-700 bg-slate-800">
                    <div className="flex items-baseline justify-between gap-3 border-b border-slate-700 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-sm text-slate-300">#{team.rank} {capitalizeName(team.ownerName)}</div>
                        <div className="truncate text-base font-semibold text-white">{capitalizeName(team.teamName)}</div>
                      </div>
                      <div className="shrink-0 text-base font-semibold tabular-nums text-emerald-400">{team.totalPoints}</div>
                    </div>
                    <div className="grid grid-cols-[2.4rem_2.6rem_minmax(0,1fr)_repeat(5,minmax(1.6rem,2.1rem))] items-end gap-x-1 px-1 py-1 text-[0.65rem] uppercase tracking-wide text-slate-400">
                      <div>Pos</div>
                      <div></div>
                      <div>Player</div>
                      {ROUNDS.map(round => (
                        <div key={round.key} className="text-center" title={round.title}>{round.label}</div>
                      ))}
                      <div className="text-center">Tot</div>
                    </div>
                    {ROSTER_SLOTS.map(slot => (
                      <MobilePlayerRow key={slot.key} player={team[slot.key]} label={slot.label} />
                    ))}
                  </div>
                ))
              ) : (
                <div className="text-white text-center py-8">No teams found. Be the first to submit a team!</div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default Home;