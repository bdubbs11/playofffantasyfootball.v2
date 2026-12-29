import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { isAdminSession } from '../lib/admin';
import { searchPlayers } from '../lib/playerSearch';
import { formatStatLine, setStatField, statFields } from '../lib/statLine';

const ROUNDS = ['Wildcard', 'Divisional', 'Conference', 'Super Bowl'];
const ROSTER_KEYS = ['qb1', 'qb2', 'wr', 'rb', 'te', 'flex1', 'flex2', 'flex3', 'flex4', 'kicker', 'def', 'sbWinner'];
const inputClass = 'border-2 border-gray-400 rounded-md px-3 py-2 bg-white text-gray-800 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-200';

function parseRoster(players) {
  let value = players;
  if (typeof value === 'string') {
    value = JSON.parse(value);
    if (typeof value === 'string') value = JSON.parse(value);
  }
  return value && typeof value === 'object' ? value : {};
}

function pointsToInputs(points) {
  const row = Array.isArray(points) ? points : [];
  return ROUNDS.map((_, index) => (
    row[index] === null || row[index] === undefined ? '' : String(row[index])
  ));
}

function parsePointInputs(inputs) {
  return inputs.map((value) => {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return null;
    const number = Number(trimmed);
    if (Number.isNaN(number)) {
      throw new Error('Points must be numbers. Leave a round blank if it has not been played.');
    }
    return number;
  });
}

function sumPoints(points) {
  return (points || []).reduce((sum, value) => {
    if (value === null || value === undefined || value === '') return sum;
    const number = Number(value);
    return Number.isNaN(number) ? sum : sum + number;
  }, 0);
}

function capitalizeName(name) {
  if (!name) return '';
  return name.split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
}

function displayName(player) {
  if (!player) return '';
  if (player.position === 'DEF' || player.position === 'SB Winner') return player.team;
  return capitalizeName(player.name);
}

function cloneStats(stats) {
  const row = Array.isArray(stats) ? stats : [];
  return ROUNDS.map((_, index) => (
    row[index] && typeof row[index] === 'object' ? JSON.parse(JSON.stringify(row[index])) : null
  ));
}

function UpdateTeam() {
  const deniedRef = useRef(false);
  const [status, setStatus] = useState('loading');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [teams, setTeams] = useState([]);
  const [players, setPlayers] = useState([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [draftPoints, setDraftPoints] = useState(['', '', '', '']);
  const [draftStats, setDraftStats] = useState([null, null, null, null]);
  const [dataError, setDataError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetMessage, setResetMessage] = useState('');
  const [isResettingSeason, setIsResettingSeason] = useState(false);
  const [isClearingInvites, setIsClearingInvites] = useState(false);

  useEffect(() => {
    let active = true;

    const applySession = (session) => {
      setTimeout(async () => {
        if (!active) return;
        if (!session) {
          setStatus(deniedRef.current ? 'denied' : 'signedOut');
          return;
        }

        const result = await isAdminSession(session);
        if (!active) return;
        if (result.error) {
          setAuthError(result.error.message);
          setStatus('signedOut');
          return;
        }
        if (!result.allowed) {
          deniedRef.current = true;
          setStatus('denied');
          await supabase.auth.signOut();
          return;
        }

        deniedRef.current = false;
        setStatus('ready');
      }, 0);
    };

    supabase.auth.getSession().then(({ data }) => {
      if (active) applySession(data.session);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (status !== 'ready') return undefined;
    let active = true;

    const loadLeague = async () => {
      setDataError('');
      const [teamsResult, playersResult] = await Promise.all([
        supabase.from('fantasy_teams').select('id, owner_name, team_name, players, total_points').order('team_name'),
        supabase.from('players').select('id, name, team, position, points, stats').order('name'),
      ]);

      if (!active) return;
      if (teamsResult.error || playersResult.error) {
        setDataError(teamsResult.error?.message || playersResult.error?.message || 'Could not load players.');
        return;
      }
      setTeams(teamsResult.data || []);
      setPlayers(playersResult.data || []);
    };

    loadLeague();
    return () => {
      active = false;
    };
  }, [status]);

  const matches = useMemo(() => searchPlayers(players, query), [players, query]);

  const affectedTeams = useMemo(() => {
    if (!selected) return [];
    return teams.filter(team => {
      try {
        const roster = parseRoster(team.players);
        return ROSTER_KEYS.some(key => roster[key] === selected.id);
      } catch {
        return false;
      }
    });
  }, [teams, selected]);

  const pointDelta = selected
    ? sumPoints(draftPoints) - sumPoints(selected.points)
    : 0;

  const openPlayer = (player) => {
    setSelected(player);
    setDraftPoints(pointsToInputs(player.points));
    setDraftStats(cloneStats(player.stats));
    setQuery('');
    setSaveError('');
    setSaveMessage('');
  };

  const signIn = async (event) => {
    event.preventDefault();
    setAuthError('');
    setIsSigningIn(true);
    deniedRef.current = false;
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setIsSigningIn(false);
    if (error) {
      setAuthError(error.message);
      setStatus('signedOut');
    }
  };

  const signOut = async () => {
    deniedRef.current = false;
    await supabase.auth.signOut();
    setTeams([]);
    setPlayers([]);
    setSelected(null);
    setResetError('');
    setResetMessage('');
  };

  const deleteAllRows = async (table) => {
    const { error } = await supabase.from(table).delete().not('id', 'is', null);
    if (error) throw error;
  };

  const resetSeason = async () => {
    const confirmed = window.confirm(
      'Reset the season? This deletes every fantasy team, scored player, and possible player. This cannot be undone.'
    );
    if (!confirmed) return;

    setIsResettingSeason(true);
    setResetError('');
    setResetMessage('');
    try {
      await deleteAllRows('fantasy_teams');
      await deleteAllRows('players');
      await deleteAllRows('possible_players');
      setTeams([]);
      setPlayers([]);
      setSelected(null);
      setResetMessage('Season reset. Fantasy teams, scored players, and possible players were cleared.');
    } catch (error) {
      setResetError(error.message || 'Could not reset the season.');
    } finally {
      setIsResettingSeason(false);
    }
  };

  const clearInvitedEmails = async () => {
    const confirmed = window.confirm(
      'Clear every invited email? Owners will not be able to enter a team until new invites are added.'
    );
    if (!confirmed) return;

    setIsClearingInvites(true);
    setResetError('');
    setResetMessage('');
    try {
      await deleteAllRows('invited_emails');
      setResetMessage('Invited emails were cleared.');
    } catch (error) {
      setResetError(error.message || 'Could not clear invited emails.');
    } finally {
      setIsClearingInvites(false);
    }
  };

  const savePlayer = async (event) => {
    event.preventDefault();
    if (!selected) return;
    setIsSaving(true);
    setSaveError('');
    setSaveMessage('');

    try {
      const points = parsePointInputs(draftPoints);
      const { error } = await supabase
        .from('players')
        .update({ points, stats: draftStats })
        .eq('id', selected.id);
      if (error) throw error;

      const { data: freshTeams, error: teamsError } = await supabase.from('fantasy_teams').select('id, players');
      if (teamsError) throw teamsError;
      const { data: freshPlayers, error: playersError } = await supabase.from('players').select('id, points');
      if (playersError) throw playersError;

      const pointsById = {};
      (freshPlayers || []).forEach(player => {
        pointsById[player.id] = player.points;
      });

      const ranked = (freshTeams || []).map(team => {
        const roster = parseRoster(team.players);
        const total = ROSTER_KEYS.reduce((sum, key) => sum + sumPoints(pointsById[roster[key]]), 0);
        return { id: team.id, total_points: total };
      }).sort((a, b) => b.total_points - a.total_points);

      for (let index = 0; index < ranked.length; index += 1) {
        const { error: rankError } = await supabase
          .from('fantasy_teams')
          .update({ total_points: ranked[index].total_points, rank: index + 1 })
          .eq('id', ranked[index].id);
        if (rankError) throw rankError;
      }

      const [teamsResult, playersResult] = await Promise.all([
        supabase.from('fantasy_teams').select('id, owner_name, team_name, players, total_points').order('team_name'),
        supabase.from('players').select('id, name, team, position, points, stats').order('name'),
      ]);
      if (teamsResult.error) throw teamsResult.error;
      if (playersResult.error) throw playersResult.error;

      const nextPlayers = playersResult.data || [];
      setTeams(teamsResult.data || []);
      setPlayers(nextPlayers);
      const refreshed = nextPlayers.find(player => player.id === selected.id);
      if (refreshed) {
        setSelected(refreshed);
        setDraftPoints(pointsToInputs(refreshed.points));
        setDraftStats(cloneStats(refreshed.stats));
      }
      setSaveMessage('Player saved.');
    } catch (error) {
      setSaveError(error.message || 'Could not save this player.');
    } finally {
      setIsSaving(false);
    }
  };

  if (status === 'loading') {
    return <p className="px-6 py-16 text-center text-white">Loading...</p>;
  }

  if (status !== 'ready') {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <h1 className="mb-6 text-center text-3xl font-bold text-white">Update Team</h1>
        <form onSubmit={signIn} className="rounded-lg bg-gray-200 p-6 shadow-lg">
          <p className="mb-4 text-sm text-gray-700">Sign in with the commissioner account.</p>
          {status === 'denied' && <p className="mb-4 text-sm text-red-700">This account cannot update teams.</p>}
          {authError && <p className="mb-4 text-sm text-red-700">{authError}</p>}
          <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-gray-700" htmlFor="admin-email">Email</label>
          <input id="admin-email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className={`${inputClass} mb-4 w-full`} />
          <label className="mb-1 block text-sm font-semibold uppercase tracking-wide text-gray-700" htmlFor="admin-password">Password</label>
          <input id="admin-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className={`${inputClass} mb-6 w-full`} />
          <button type="submit" disabled={isSigningIn} className="w-full rounded-md bg-sky-500 px-4 py-3 font-semibold text-white hover:bg-sky-600 disabled:opacity-60">
            {isSigningIn ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    );
  }

  const deltaText = pointDelta > 0
    ? `gaining ${pointDelta} points`
    : pointDelta < 0
      ? `losing ${Math.abs(pointDelta)} points`
      : 'unchanged';

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-3xl font-bold text-white">Update Team</h1>
        <button type="button" onClick={signOut} className="text-sm text-sky-300 hover:text-sky-100">Sign out</button>
      </div>
      {dataError && <p className="mb-4 text-red-300">{dataError}</p>}

      <div className="mb-8 rounded-lg border border-slate-600 bg-slate-800 p-4">
        <h2 className="mb-2 text-lg font-semibold text-white">Season reset</h2>
        <p className="mb-4 text-sm text-slate-300">
          Use these before starting a new year. Reset season clears teams, scored players, and the draft catalog. Clear invited emails empties the invite list.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={resetSeason}
            disabled={isResettingSeason || isClearingInvites}
            className="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {isResettingSeason ? 'Resetting season...' : 'Reset season'}
          </button>
          <button
            type="button"
            onClick={clearInvitedEmails}
            disabled={isResettingSeason || isClearingInvites}
            className="rounded-md bg-amber-600 px-4 py-2 font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
          >
            {isClearingInvites ? 'Clearing invites...' : 'Clear invited emails'}
          </button>
        </div>
        {resetError && <p className="mt-3 text-sm text-red-300">{resetError}</p>}
        {resetMessage && <p className="mt-3 text-sm text-emerald-300">{resetMessage}</p>}
      </div>

      <div className="relative mb-8">
        <label htmlFor="player-search" className="mb-2 block text-sm font-semibold uppercase tracking-wide text-slate-300">Search players</label>
        <input
          id="player-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className={`${inputClass} w-full`}
          placeholder="Start typing a player or team"
          autoComplete="off"
        />
        {query.trim() && (
          <ul className="mt-1 max-h-72 w-full overflow-auto rounded-md border border-gray-300 bg-white shadow-lg">
            {matches.length === 0 && <li className="px-4 py-3 text-sm text-gray-500">No matches</li>}
            {matches.map(player => (
              <li key={player.id}>
                <button type="button" onClick={() => openPlayer(player)} className="flex w-full items-center justify-between px-4 py-3 text-left text-gray-800 hover:bg-sky-50">
                  <span className="font-semibold">{displayName(player)}</span>
                  <span className="text-sm text-gray-500">{player.team} · {player.position}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selected && (
        <form onSubmit={savePlayer} className="rounded-lg bg-gray-200 p-4 shadow-lg md:p-8">
          <h2 className="mb-1 text-2xl font-bold text-gray-900">{displayName(selected)}</h2>
          <p className="mb-6 text-sm text-gray-600">{selected.team} · {selected.position}</p>

          <div className="flex flex-col gap-6">
            {ROUNDS.map((round, index) => {
              const stats = draftStats[index];
              const fields = statFields(stats);
              const played = draftPoints[index] !== '' || stats;
              return (
                <div key={round} className="border-t border-gray-300 pt-4">
                  <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-700">{round}</h3>
                    <label className="text-xs font-semibold uppercase tracking-wide text-gray-600">
                      Points
                      <input
                        inputMode="decimal"
                        value={draftPoints[index]}
                        onChange={(event) => setDraftPoints(current => current.map((value, pointIndex) => (
                          pointIndex === index ? event.target.value : value
                        )))}
                        className={`${inputClass} mt-1 w-28`}
                      />
                    </label>
                  </div>
                  {played && stats ? (
                    <>
                      <p className="mb-3 text-sm text-gray-800">{formatStatLine(stats)}</p>
                      {fields.length > 0 && (
                        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                          {fields.map(field => (
                            <label key={field.path} className="text-xs font-semibold uppercase tracking-wide text-gray-600">
                              {field.label}
                              <input
                                inputMode="decimal"
                                value={field.value}
                                onChange={(event) => setDraftStats(current => current.map((week, weekIndex) => (
                                  weekIndex === index ? setStatField(week, field.path, event.target.value) : week
                                )))}
                                className={`${inputClass} mt-1 w-full`}
                              />
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-gray-500">No stat line for this week.</p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-8 rounded-md bg-white p-4 text-gray-800">
            <p className="font-semibold">
              Updating {affectedTeams.length} {affectedTeams.length === 1 ? 'team' : 'teams'}. {displayName(selected)} is {deltaText}.
            </p>
            {affectedTeams.length > 0 && pointDelta !== 0 && (
              <p className="mt-1 text-sm">Each of those team totals will move by {Math.abs(pointDelta)}.</p>
            )}
            <ul className="mt-3 space-y-1 text-sm">
              {affectedTeams.map(team => (
                <li key={team.id}>{team.team_name} — {team.owner_name}</li>
              ))}
              {affectedTeams.length === 0 && <li>No fantasy team has this player.</li>}
            </ul>
          </div>

          {saveError && <p className="mt-4 text-sm text-red-700">{saveError}</p>}
          {saveMessage && <p className="mt-4 text-sm text-green-700">{saveMessage}</p>}
          <button type="submit" disabled={isSaving} className="mt-6 rounded-md bg-sky-500 px-6 py-3 font-semibold text-white hover:bg-sky-600 disabled:opacity-60">
            {isSaving ? 'Saving...' : 'Save player'}
          </button>
        </form>
      )}
    </div>
  );
}

export default UpdateTeam;
