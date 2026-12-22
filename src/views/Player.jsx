import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { ImageWithFallback, ROUNDS, skillHeadshot } from '../components/TeamRow';

const capitalizeName = (name) => {
  if (!name) return '';
  return name
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
};

const parseRoster = (playersField) => {
  let value = playersField;
  try {
    if (typeof value === 'string') {
      value = JSON.parse(value);
      if (typeof value === 'string') value = JSON.parse(value);
    }
  } catch {
    return {};
  }
  return value && typeof value === 'object' ? value : {};
};

const rosterIncludes = (roster, playerId) => (
  Object.values(roster).some(id => id && String(id) === String(playerId))
);

function Player() {
  const { id } = useParams();
  const [player, setPlayer] = useState(null);
  const [owners, setOwners] = useState([]);
  const [teamCount, setTeamCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setMissing(false);

      const { data: playerRow, error: playerError } = await supabase
        .from('players')
        .select('id, name, team, position, points, won, possible_players(headshot_url)')
        .eq('id', id)
        .maybeSingle();

      if (cancelled) return;

      if (playerError || !playerRow) {
        setPlayer(null);
        setMissing(true);
        setLoading(false);
        return;
      }

      const { data: fantasyTeams, error: teamsError } = await supabase
        .from('fantasy_teams')
        .select('id, owner_name, team_name, players');

      if (cancelled) return;

      const teams = teamsError ? [] : (fantasyTeams || []);
      const rosteredBy = teams.filter(team => rosterIncludes(parseRoster(team.players), playerRow.id));

      setPlayer(playerRow);
      setOwners(rosteredBy);
      setTeamCount(teams.length);
      setLoading(false);
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return <div className="py-16 text-center text-white">Loading player...</div>;
  }

  if (missing || !player) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16 text-left">
        <p className="mb-4 text-lg text-slate-300">That player could not be found.</p>
        <Link to="/" className="text-sky-400 hover:text-sky-300">Back to standings</Link>
      </div>
    );
  }

  const points = player.points || [];
  const ownership = teamCount > 0 ? Math.round((owners.length / teamCount) * 100) : 0;
  const displayName = capitalizeName(player.name);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 text-left">
      <Link to="/" className="text-sm text-sky-400 hover:text-sky-300">Back to standings</Link>

      <div className="mt-6 flex flex-col gap-8 rounded-lg border border-slate-700 bg-slate-900/40 p-6 sm:flex-row sm:items-start">
        <div className="flex shrink-0 items-start gap-6">
          <ImageWithFallback
            key={player.name}
            name={player.name}
            src={skillHeadshot({ ...player, headshotUrl: player.possible_players?.headshot_url })}
            alt={displayName}
            className="h-auto w-52 object-contain object-top"
          />
          <div className="pt-1">
            <h1 className="text-4xl font-semibold leading-none text-white">{displayName}</h1>
            <p className="mt-3 text-xl text-slate-300">{player.team}</p>
            <p className="mt-1 text-base text-slate-400">{player.position}</p>
          </div>
        </div>

        <div className="min-w-0 flex-1 sm:border-l sm:border-slate-700 sm:pl-6">
          <div className="text-sm text-slate-400">Owned by</div>
          <div className="text-3xl tabular-nums text-white">{ownership}%</div>
          <div className="text-sm text-slate-400">
            {owners.length} of {teamCount} teams
          </div>
          {owners.length > 0 ? (
            <ul className="mt-4 space-y-1">
              {owners.map(team => (
                <li key={team.id} className="text-slate-200">
                  <span className="font-medium">{capitalizeName(team.team_name)}</span>
                  <span className="text-slate-400"> · {capitalizeName(team.owner_name)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-slate-400">No fantasy team has rostered this player.</p>
          )}
        </div>
      </div>

      <h2 className="mb-3 mt-8 text-xl text-white">Weekly scores</h2>
      <div className="overflow-hidden rounded-lg border border-slate-700">
        {ROUNDS.map((round, index) => {
          const score = points[index];
          const played = score !== null && score !== undefined;
          return (
            <div key={round.key} className="flex items-center justify-between border-b border-slate-700 px-4 py-3 last:border-b-0">
              <span className="text-slate-300">{round.title}</span>
              <span className="tabular-nums text-slate-200">
                {played ? score : ''}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default Player;
