import React, { useEffect, useMemo, useState } from 'react';
import { validateTeam } from '../components/TeamValidator';
import { FittedName, ImageWithFallback, skillHeadshot, standingsGridColumns } from '../components/TeamRow';
import { searchPlayers } from '../lib/playerSearch';
import { useNavigate } from 'react-router-dom';

// imports for supabase and submit team
import { createClient } from '@supabase/supabase-js';

const supabaseURL = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseURL, supabaseAnonKey);

// Canonical name mappings - maps any variant to the canonical database name
// Use ESPN's name format as canonical (what actually appears in scraped data)
const CANONICAL_NAME_MAPPINGS = {
  // Suffix variations - map to canonical (database stores canonical)
  'brian thomas': 'brian thomas jr',
  'travis etienne': 'travis etienne jr',
  'luther burden iii': 'luther burden',  // Strip III for storage
  'luther burden': 'luther burden',      // Also handle without suffix
  
  // Dot/period variations
  'a.j. brown': 'aj brown',
  'aj brown': 'aj brown',
  'c.j. stroud': 'cj stroud',
  'cj stroud': 'cj stroud',
  
  // Existing mappings
  'jsn': 'jaxon smith-njigba',
  'cmc': 'christian mccaffrey',
  'andres borregales': 'andy borregales',
};

// Create matchable name for comparison (strips suffixes and dots for matching)
const createMatchableName = (name) => {
  if (!name) return '';
  
  let matchable = name.toLowerCase().trim();
  
  // Strip periods from initials (A.J. → AJ, C.J. → CJ)
  // But preserve single letters that aren't followed by periods (RJ stays RJ)
  matchable = matchable.replace(/\./g, '');
  
  // Strip common suffixes for matching (Jr, Sr, III, II, IV, etc.)
  // Use word boundaries to avoid matching parts of names
  matchable = matchable.replace(/\s+(jr|sr|iii|ii|iv|v)$/i, '');
  
  // Normalize spaces and hyphens
  matchable = matchable.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  
  return matchable;
};

// Normalize player name for comparison and get canonical name
const normalizePlayerName = (name) => {
  if (!name) return '';
  
  const lowerName = name.toLowerCase().trim();
  
  // Check canonical mappings first (before any processing)
  if (CANONICAL_NAME_MAPPINGS[lowerName]) {
    return CANONICAL_NAME_MAPPINGS[lowerName];
  }
  
  // Create matchable version and check if matchable version maps to canonical
  const matchable = createMatchableName(name);
  if (CANONICAL_NAME_MAPPINGS[matchable]) {
    return CANONICAL_NAME_MAPPINGS[matchable];
  }
  
  // For storage, use the matchable version (strips dots/suffixes for consistency)
  // This ensures "A.J. Brown" and "AJ Brown" both become "aj brown"
  return matchable;
};


const ROSTER_FIELDS = [
  { key: 'qb1', label: 'QB1' },
  { key: 'qb2', label: 'QB2' },
  { key: 'wr', label: 'WR' },
  { key: 'rb', label: 'RB' },
  { key: 'te', label: 'TE' },
  { key: 'flex1', label: 'Flex 1' },
  { key: 'flex2', label: 'Flex 2' },
  { key: 'flex3', label: 'Flex 3' },
  { key: 'flex4', label: 'Flex 4' },
  { key: 'kicker', label: 'K' },
  { key: 'def', label: 'DEF' },
  { key: 'sbWinner', label: 'SB Winner' },
];

const SLOT_TARGETS = {
  QB: ['qb1', 'qb2'],
  WR: ['wr', 'flex1', 'flex2', 'flex3', 'flex4'],
  RB: ['rb', 'flex1', 'flex2', 'flex3', 'flex4'],
  TE: ['te', 'flex1', 'flex2', 'flex3', 'flex4'],
  K: ['kicker'],
  DEF: ['def'],
  'SB Winner': ['sbWinner'],
};

const emptyRoster = () => Object.fromEntries(ROSTER_FIELDS.map(slot => [slot.key, null]));

const capitalizeName = (name) => {
  if (!name) return '';
  return name.split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
};

const displayPickName = (player) => {
  if (!player) return '';
  if (player.position === 'DEF' || player.position === 'SB Winner') return player.team;
  return capitalizeName(player.name);
};

function rosterToFormData(yourName, teamName, roster) {
  const form = { yourName, teamName };
  ['qb1', 'qb2', 'wr', 'rb', 'te', 'flex1', 'flex2', 'flex3', 'flex4'].forEach(key => {
    form[key] = roster[key]?.name || '';
    form[`${key}-team`] = roster[key]?.team || '';
  });
  ['flex1', 'flex2', 'flex3', 'flex4'].forEach(key => {
    form[`${key}-truepos`] = roster[key]?.position || '';
  });
  form['def-team'] = roster.def?.team || '';
  form['kicker-team'] = roster.kicker?.team || '';
  form['sbWinner-team'] = roster.sbWinner?.team || '';
  return form;
}

// i will have password protection to submit your team to the database. and then i will have
// you enter yoru email so i can confrim you only created one team. very loose managment.


function EnterTeam(){
  const navigate = useNavigate();
  const [formData, setFormData] = useState({ yourName: '', teamName: '' });
  const [roster, setRoster] = useState(emptyRoster);
  const [catalog, setCatalog] = useState([]);
  const [query, setQuery] = useState('');
  const [slotMessage, setSlotMessage] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [modalIssues, setModalIssues] = useState([]);
  const [canSubmit, setCanSubmit] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.from('possible_players').select('id, name, team, position, headshot_url').then(({ data, error }) => {
      if (active && !error) setCatalog(data || []);
    });
    return () => {
      active = false;
    };
  }, []);

  const matches = useMemo(() => searchPlayers(catalog, query), [catalog, query]);

  const handleInputChange = (name, value) => {
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  const addPick = (player) => {
    const alreadyPicked = Object.values(roster).some(pick => pick?.id === player.id);
    if (alreadyPicked) {
      setSlotMessage('That player is already on the team.');
      return;
    }
    const targets = SLOT_TARGETS[player.position];
    const slot = targets?.find(key => !roster[key]);
    if (!slot) {
      setSlotMessage(targets ? `No open ${player.position} spot.` : 'That position cannot be rostered.');
      return;
    }
    setRoster(current => ({ ...current, [slot]: player }));
    setQuery('');
    setSlotMessage('');
  };

  const removePick = (key) => {
    setRoster(current => ({ ...current, [key]: null }));
    setSlotMessage('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const missing = ROSTER_FIELDS.filter(slot => !roster[slot.key]);
    if (missing.length) {
      setSlotMessage('Fill every spot before submitting.');
      return;
    }
    const validationResult = validateTeam(rosterToFormData(formData.yourName, formData.teamName, roster));
    setModalIssues(validationResult.issues);
    setCanSubmit(validationResult.isValid);
    setModalOpen(true);
    // Reset password and email when modal opens
    setPassword('');
    setShowPassword(false);
    setEmail('');
    setSubmitError('');
    setIsSubmitting(false);
  }

  const submitTeam = async () => {
    // Prevent double submission
    if (isSubmitting) {
      return;
    }
    
    setIsSubmitting(true);
    setSubmitError('');
    
    // Validate password
    const correctPassword = import.meta.env.VITE_PLAYOFF_PASSWORD;
    if (password !== correctPassword) {
      setSubmitError('Incorrect password');
      setIsSubmitting(false);
      return;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      setSubmitError('Please enter a valid email address');
      setIsSubmitting(false);
      return;
    }

    // Normalize email: lowercase and trim whitespace
    const normalizedEmail = email.trim().toLowerCase();

    try {
      // Check if email is in invited_emails table (case-insensitive comparison)
      // Query all invited emails and find match case-insensitively
      const { data: allInvitedEmails, error: invitedError } = await supabase
        .from('invited_emails')
        .select('id, used, email');

      if (invitedError) {
        throw invitedError;
      }

      // Find matching email case-insensitively
      const invitedEmail = allInvitedEmails?.find(
        inv => inv.email?.toLowerCase().trim() === normalizedEmail
      );

      if (!invitedEmail) {
        setSubmitError('This email is not on the invite list. Please use an invited email address.');
        setIsSubmitting(false);
        return;
      }

      if (invitedEmail.used) {
        setSubmitError('This email has already been used to create a team. Only one team per email is allowed.');
        setIsSubmitting(false);
        return;
      }

      // Also check if email already exists in fantasy_teams (extra safety check)
      const { data: allExistingTeams, error: checkError } = await supabase
        .from('fantasy_teams')
        .select('id, email');

      if (checkError) {
        throw checkError;
      }

      const existingTeam = allExistingTeams?.find(
        team => team.email?.toLowerCase().trim() === normalizedEmail
      );

      if (existingTeam) {
        setSubmitError('This email has already been used to create a team. Only one team per email is allowed.');
        setIsSubmitting(false);
        return;
      }

      const picks = ROSTER_FIELDS.map(slot => ({ slot: slot.key, player: roster[slot.key] }));
      const { data: existingPlayers, error: existingError } = await supabase
        .from('players')
        .select('id, name, team, position, possible_player_id');

      if (existingError) throw existingError;

      const rosterIds = {};
      const newPlayers = [];
      const queuedCatalogIds = new Set();

      picks.forEach(({ slot, player }) => {
        const existing = (existingPlayers || []).find(row => row.possible_player_id === player.id)
          || (existingPlayers || []).find(row =>
            row.position === player.position &&
            normalizePlayerName(row.name) === normalizePlayerName(player.name) &&
            normalizePlayerName(row.team) === normalizePlayerName(player.team)
          );
        if (existing) {
          rosterIds[slot] = existing.id;
          return;
        }
        if (!queuedCatalogIds.has(player.id)) {
          queuedCatalogIds.add(player.id);
          newPlayers.push({
            slot,
            row: {
              name: normalizePlayerName(player.name),
              team: player.team,
              position: player.position,
              possible_player_id: player.id,
              points: [null, null, null, null],
              won: [null, null, null, null],
            },
          });
        }
      });

      if (newPlayers.length > 0) {
        const { data, error: insertError } = await supabase
          .from('players')
          .insert(newPlayers.map(item => item.row))
          .select();

        if (insertError) throw insertError;
        (data || []).forEach(inserted => {
          newPlayers
            .filter(item => item.row.possible_player_id === inserted.possible_player_id)
            .forEach(item => {
              rosterIds[item.slot] = inserted.id;
            });
        });
      }

      const fantasyTeam = {
        owner_name: formData.yourName,
        team_name: formData.teamName,
        email: normalizedEmail,
        players: JSON.stringify({
          qb1: rosterIds.qb1,
          qb2: rosterIds.qb2,
          wr: rosterIds.wr,
          rb: rosterIds.rb,
          te: rosterIds.te,
          flex1: rosterIds.flex1,
          flex2: rosterIds.flex2,
          flex3: rosterIds.flex3,
          flex4: rosterIds.flex4,
          def: rosterIds.def,
          kicker: rosterIds.kicker,
          sbWinner: rosterIds.sbWinner,
        }),
        total_points: 0,
        rank: 0,
      };

      // 6️⃣ Insert fantasy team into the database
      const { data: teamData, error: teamError } = await supabase
        .from('fantasy_teams')
        .insert([fantasyTeam]);

      if (teamError) throw teamError;

      console.log('Team saved:', teamData);

      // 7️⃣ Update invited_emails to mark email as used
      // Use the actual email from the database record for the update
      const { error: updateError } = await supabase
        .from('invited_emails')
        .update({ 
          used: true,
          used_at: new Date().toISOString()
        })
        .eq('id', invitedEmail.id);

      if (updateError) {
        console.error('Error updating invited_emails:', updateError);
        throw updateError;
      }

      // Reset form and show success modal
      setFormData({ yourName: '', teamName: '' });
      setRoster(emptyRoster());
      setQuery('');
      setModalOpen(false);
      setIsSubmitting(false);
      setShowSuccessModal(true);

    } catch (err) {
      console.error(err);
      setSubmitError('An error occurred while submitting your team. Please try again.');
      setIsSubmitting(false);
    }
  };



  return (
    <>
    <div className="flex flex-col flex-1 min-h-screen">
    <div className="container mx-auto px-4 w-full"> 
      <div className="flex flex-col items-center justify-center mt-10 mb-6">
          <h1 className="text-2xl md:text-4xl font-bold mb-8 text-white">Enter Team</h1>

        {/* form for entering team */}
          <form className="w-full max-w-6xl" onSubmit={handleSubmit}>
            <div className="bg-gray-200 rounded-lg p-4 md:p-8 shadow-lg">
              {/* Owner and Team Name Section */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                  <div className="flex flex-col">
                    <label htmlFor="your-name" className="text-gray-700 font-semibold mb-2 text-sm uppercase tracking-wide"> Your Name </label>
                    <input type="text" id="your-name" name="your-name" value={formData.yourName} onChange={(e) => handleInputChange('yourName', e.target.value)} required className="border-2 border-gray-400 rounded-md px-4 py-3 bg-white text-gray-800 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-200 transition-all" placeholder="Enter your name" />
                  </div>
                  <div className="flex flex-col">
                    <label htmlFor="team-name" className="text-gray-700 font-semibold mb-2 text-sm uppercase tracking-wide"> Team Name </label>
                    <input type="text" id="team-name" name="team-name" value={formData.teamName} onChange={(e) => handleInputChange('teamName', e.target.value)} required className="border-2 border-gray-400 rounded-md px-4 py-3 bg-white text-gray-800 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-200 transition-all" placeholder="Enter team name" /> 
                  </div>
                </div>

                <div className="relative">
                  <label htmlFor="player-search" className="text-gray-700 font-semibold mb-2 text-sm uppercase tracking-wide">Search players</label>
                  <input
                    id="player-search"
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (matches[0]) addPick(matches[0]);
                      }
                    }}
                    className="w-full border-2 border-gray-400 rounded-md px-4 py-3 bg-white text-gray-800 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-200 transition-all"
                    placeholder="Start typing a player or team"
                    autoComplete="off"
                  />
                  {query.trim() && (
                    <ul className="mt-1 max-h-72 w-full overflow-auto rounded-md border border-gray-300 bg-white shadow-lg">
                      {matches.length === 0 && (
                        <li className="px-4 py-3 text-sm text-gray-500">No matches</li>
                      )}
                      {matches.map(player => (
                        <li key={player.id}>
                          <button
                            type="button"
                            onClick={() => addPick(player)}
                            className="flex w-full items-center gap-3 px-4 py-3 text-left text-gray-800 hover:bg-sky-50"
                          >
                            <ImageWithFallback
                              name={player.position === 'DEF' || player.position === 'SB Winner' ? player.team : player.name}
                              src={skillHeadshot(player)}
                              alt=""
                              className="h-10 w-10 object-contain object-top"
                            />
                            <span className="font-semibold">{displayPickName(player)}</span>
                            <span className="ml-auto text-sm text-gray-500">{player.team} · {player.position}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {slotMessage && <p className="mt-3 text-sm text-red-700">{slotMessage}</p>}
                </div>

                {/* Submit Button */}
                <div className="mt-8 flex justify-center">
                  <button type="submit" className="bg-sky-500 hover:bg-sky-600 text-white font-semibold py-3 px-8 rounded-md ease-in-out duration-300 shadow-md hover:shadow-lg w-full md:w-auto">Submit Team</button>
              </div>
            </div>
          </form>

          <div className="mt-8 w-full overflow-x-auto pb-6">
            <div className="min-w-[1100px]">
              <div
                className="mb-2 grid w-full items-end text-slate-300"
                style={{ gridTemplateColumns: standingsGridColumns }}
              >
                <div className="px-1.5 text-center text-sm text-slate-400">Team</div>
                {ROSTER_FIELDS.map(slot => (
                  <div key={slot.key} className="min-w-0 px-0.5 text-center text-sm text-slate-400">{slot.label}</div>
                ))}
              </div>
              <div
                className="grid w-full items-stretch rounded-md border border-slate-700"
                style={{ gridTemplateColumns: standingsGridColumns }}
              >
                <div className="flex min-w-0 flex-col justify-center px-1.5 py-2 text-center">
                  <div className="text-base font-semibold leading-tight text-white">{formData.teamName || 'Team'}</div>
                  <div className="mt-0.5 text-sm leading-tight text-slate-400">{formData.yourName || 'Owner'}</div>
                </div>
                {ROSTER_FIELDS.map(slot => {
                  const player = roster[slot.key];
                  const name = displayPickName(player);
                  const body = player ? (
                    <>
                      <ImageWithFallback name={player.position === 'DEF' || player.position === 'SB Winner' ? player.team : player.name} src={skillHeadshot(player)} alt={name} className="mx-auto h-16 w-full object-contain object-top" />
                      <FittedName
                        name={name}
                        className="mt-2.5 w-full whitespace-nowrap text-center text-[clamp(1rem,15cqw,1.25rem)] font-semibold leading-normal text-white"
                      />
                    </>
                  ) : (
                    <div className="h-16" />
                  );
                  if (!player) {
                    return <div key={slot.key} className="@container flex min-w-0 flex-col px-1 py-2">{body}</div>;
                  }
                  return (
                    <button
                      key={slot.key}
                      type="button"
                      onClick={() => removePick(slot.key)}
                      title={`Remove ${name}`}
                      className="@container flex min-w-0 flex-col px-1 py-2 text-left hover:bg-slate-700/40"
                    >
                      {body}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-sm text-slate-400">Click a player to remove them.</p>
            </div>
          </div>
        </div>
    </div>
    </div>

    {/* Modal for validation */}
    {modalOpen && (
      <div className="fixed inset-0 bg-transparent backdrop-blur-sm flex justify-center items-center z-50 h-full w-full p-4">
        <div className="bg-white p-6 rounded-lg shadow-lg w-full max-w-md">
          <h2 className="text-xl font-bold mb-3">
            {canSubmit ? "Your Team Passes!" : "Rule Violations"}
          </h2>

          {!canSubmit && (
            <ul className="text-red-600 list-disc pl-4">
              {modalIssues.map((issue, i) => <li key={i}>{issue}</li>)}
            </ul>
          )}

          {canSubmit && (
            <>
              <p className="text-black mb-4">Everything looks good! You are ready to submit!</p>
              
              <div className="flex flex-col gap-3 mb-4">
                <div className="flex flex-col">
                  <label htmlFor="modal-email" className="text-gray-700 mb-2 font-semibold mb-1 text-sm">Email</label>
                  <input 
                    type="email" 
                    id="modal-email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="border-2 border-gray-400 rounded-md px-3 py-2 bg-white text-gray-800 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-200 transition-all"
                    placeholder="Enter your email"
                  />
                </div>
                
                <div className="flex flex-col">
                  <label htmlFor="modal-password" className="text-gray-700 font-semibold mb-1 text-sm">Password</label>
                  <div className="relative">
                    <input 
                      type={showPassword ? 'text' : 'password'}
                      id="modal-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          submitTeam();
                        }
                      }}
                      className="w-full border-2 border-gray-400 rounded-md px-3 py-2 pr-16 bg-white text-gray-800 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-200 transition-all"
                      placeholder="Enter password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-sm font-semibold text-sky-600 hover:text-sky-700"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>
              </div>

              {submitError && (
                <p className="text-red-600 text-sm mb-3">{submitError}</p>
              )}
            </>
          )}

          <div className="flex justify-between gap-3 mt-5 mx-auto">
            <button onClick={() => setModalOpen(false)} className="px-4 py-2 bg-gray-500 rounded ease-in-out duration-300">Close</button>

            {canSubmit && (
              <button
                type="button"
                onClick={submitTeam}
                disabled={isSubmitting}
                className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded ease-in-out duration-300 disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting...' : 'Submit'}
              </button>
            )}
          </div>
        </div>
      </div>
    )}

    {/* Success confirmation modal */}
    {showSuccessModal && (
      <div className="fixed inset-0 bg-black bg-opacity-50 backdrop-blur-sm flex justify-center items-center z-50 h-full w-full p-4">
        <div className="bg-white p-6 rounded-lg shadow-lg w-full max-w-md text-center">
          <div className="mb-4">
            <svg className="mx-auto h-16 w-16 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold mb-4 text-gray-800">Team Submitted Successfully!</h2>
          <p className="text-gray-700 mb-2">Your team has been saved.</p>
          <p className="text-gray-700 font-semibold mb-6">
            Check back Friday, January 9th at 6:30 PM EST to see everyone's teams!
          </p>
          <button 
            onClick={() => {
              setShowSuccessModal(false);
              navigate('/');
            }}
            className="w-full px-6 py-3 bg-sky-500 hover:bg-sky-600 text-white font-semibold rounded-md ease-in-out duration-300"
          >
            OK
          </button>
        </div>
      </div>
    )}
    </>
  )
}

export default EnterTeam;