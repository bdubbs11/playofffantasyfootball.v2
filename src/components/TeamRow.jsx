import React, { useState, useRef, useLayoutEffect, useEffect } from 'react';
import { Link } from 'react-router-dom';

const getImagePath = (name, capitalize = false) => {
  if (!name) return '/images/placeholder.png';
  if (capitalize) {
    const capitalized = name
      .split(' ')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join('');
    return `/images/${capitalized}.png`;
  }
  return `/images/${name.replace(/\s+/g, '')}.png`;
};

export const ImageWithFallback = ({ name, alt, className, src }) => {
  const [imgSrc, setImgSrc] = useState(src || getImagePath(name, false));
  const [attempt, setAttempt] = useState(src ? -1 : 0);

  useEffect(() => {
    setImgSrc(src || getImagePath(name, false));
    setAttempt(src ? -1 : 0);
  }, [name, src]);

  const handleError = () => {
    if (attempt < 0) {
      setImgSrc(getImagePath(name, false));
      setAttempt(0);
    } else if (attempt === 0) {
      setImgSrc(getImagePath(name, true));
      setAttempt(1);
    } else if (attempt === 1) {
      setImgSrc('images/placeholder.png');
      setAttempt(2);
    }
  };

  return <img src={imgSrc} alt={alt} className={className} onError={handleError} />;
};

export const skillHeadshot = (player) => {
  if (!player || player.position === 'DEF' || player.position === 'SB Winner') return null;
  return player.headshot_url || player.headshotUrl || null;
};

export const ROSTER_SLOTS = [
  { key: 'qb1', label: 'QB1' },
  { key: 'qb2', label: 'QB2' },
  { key: 'wr', label: 'WR' },
  { key: 'rb', label: 'RB' },
  { key: 'te', label: 'TE' },
  { key: 'flex1', label: 'Flex 1' },
  { key: 'flex2', label: 'Flex 2' },
  { key: 'flex3', label: 'Flex 3' },
  { key: 'flex4', label: 'Flex 4' },
  { key: 'k', label: 'K' },
  { key: 'def', label: 'DEF' },
  { key: 'sbWinner', label: 'SB Winner' },
];

export const ROUNDS = [
  { key: 'wildcard', label: 'WC', title: 'Wildcard' },
  { key: 'divisional', label: 'DIV', title: 'Divisional' },
  { key: 'conference', label: 'CF', title: 'Conference' },
  { key: 'superBowl', label: 'SB', title: 'Super Bowl' },
];

export const standingsGridColumns = `minmax(7.25rem, 8.75rem) repeat(${ROSTER_SLOTS.length}, minmax(0, 1fr))`;

const capitalizeName = (name) => {
  if (!name) return '';
  return name
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
};

const formatScore = (value) => (
  value !== null && value !== undefined ? value : '-'
);

const NAME_SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);

const abbreviateName = (name) => {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return name;

  let lastIndex = parts.length - 1;
  if (NAME_SUFFIXES.has(parts[lastIndex].toLowerCase()) && lastIndex > 1) {
    lastIndex -= 1;
  }

  const suffix = lastIndex < parts.length - 1 ? ` ${parts.slice(lastIndex + 1).join(' ')}` : '';
  const initial = parts[0].replace(/\./g, '').charAt(0);
  return `${initial}. ${parts[lastIndex]}${suffix}`;
};

export function FittedName({ name, className }) {
  const ref = useRef(null);
  const [label, setLabel] = useState(name);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const measure = () => {
      const style = getComputedStyle(el);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const available = el.clientWidth;
      if (!available) return;

      const fullWidth = ctx.measureText(name).width;
      const text = fullWidth <= available ? name : abbreviateName(name);
      const textWidth = text === name ? fullWidth : ctx.measureText(text).width;
      setLabel(text);
      setScale(textWidth <= available ? 1 : available / textWidth);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [name]);

  return (
    <div
      ref={ref}
      className={className}
      title={name}
      style={scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'center' } : undefined}
    >
      {label}
    </div>
  );
}

function PlayerCell({ player }) {
  const name = capitalizeName(player?.name) || 'Unknown';
  const eliminated = Boolean(player?.isEliminated);
  const scoreTitle = ROUNDS
    .map(round => `${round.title}: ${formatScore(player?.points?.[round.key])}`)
    .join(' · ');

  const body = (
    <>
      <ImageWithFallback
        name={player?.name}
        src={skillHeadshot(player)}
        alt={name}
        className="mx-auto h-16 w-full object-contain object-top"
      />
      <FittedName
        name={name}
        className="mt-2.5 w-full whitespace-nowrap text-center text-[clamp(1rem,15cqw,1.25rem)] font-semibold leading-normal text-white"
      />
      <div className="mt-2.5 grid grid-cols-2 gap-x-1 gap-y-1.5 text-center text-[clamp(0.8125rem,11cqw,1rem)] font-normal leading-snug text-slate-300">
        {ROUNDS.map(round => (
          <div key={round.key} title={round.title} className="min-w-0 tabular-nums">
            <div>{round.label}</div>
            <div>{formatScore(player?.points?.[round.key])}</div>
          </div>
        ))}
      </div>
    </>
  );

  const className = `@container flex h-full min-w-0 flex-col px-1 py-2 ${eliminated ? 'bg-black' : ''} ${player?.id ? 'hover:bg-slate-700/40' : ''}`;
  const title = `${name} — ${scoreTitle}${eliminated ? ' — Eliminated' : ''}`;

  if (!player?.id) {
    return (
      <div className={className} title={title}>
        {body}
      </div>
    );
  }

  return (
    <Link
      to={`/players/${player.id}`}
      className={className}
      title={title}
    >
      {body}
    </Link>
  );
}

function TeamRow({ team }) {
  const teamName = capitalizeName(team.teamName);
  const ownerName = capitalizeName(team.ownerName);

  return (
    <div
      className="mb-2 grid w-full items-stretch rounded-md border border-slate-700"
      style={{ gridTemplateColumns: standingsGridColumns }}
    >
      <div
        className="flex min-w-0 flex-col justify-center px-1.5 py-2 text-center"
        title={`${teamName} — ${ownerName} — ${team.totalPoints} pts`}
      >
        <div className="text-base text-slate-300">#{team.rank}</div>
        <div className="text-base font-semibold leading-tight text-white">{teamName}</div>
        <div className="mt-0.5 text-sm leading-tight text-slate-400">{ownerName}</div>
        <div className="mt-1 text-base tabular-nums text-emerald-400">{team.totalPoints}</div>
      </div>

      {ROSTER_SLOTS.map(slot => (
        <PlayerCell key={slot.key} player={team[slot.key]} />
      ))}
    </div>
  );
}

export default TeamRow;
