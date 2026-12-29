import React from 'react';

const COMMISSIONER_NOTE = `Greetings fellow owners,

That’s a wrap. Super Bowl Sunday is in the books, the Seahawks took it, and the Patriots are headed home. Some of you cashed in. Some of you watched Drake Maye drop 64 in a loss and still felt sick about it. That’s fantasy football.

Go Aztecs! closed hard with 206 points this week and finished on top. Jlbshak stayed right on their heels, and 2026 Is The New 2015 never really let the race get comfortable.

Week 4 top dogs:
Seahawks Defense: 66 points
Drake Maye: 64 points
Rhamondre Stevenson: 58 points
Jason Myers: 57 points
Kenneth Walker: 48 points

To the Zach Charbonnet (0), Patriots Super Bowl win (0), Andy Borregales (4), and Jaxon Smith-Njigba (12) owners — rough ending, but you made it to the last Sunday. That’s more than most of this league can say.

Final standings: Go Aztecs! (Bob Lang) takes it with 710. Jlbshak (Jeremy Bershak) finishes at 699, and 2026 Is The New 2015 (Elena Cooper) holds third at 668.5. Eleven points. That’s how close this stayed until the last snap.

Thanks for playing. Enjoy the offseason, and send any rule ideas my way before next year.`;

function Commissioner() {
  const paragraphs = COMMISSIONER_NOTE.split(/\n\s*\n/).filter(Boolean);

  return (
    <div className="mx-auto max-w-2xl px-6 py-16 text-left">
      <h1 className="mb-6 text-4xl font-bold text-white">Commissioner Notes</h1>
      <div className="space-y-4 text-lg leading-relaxed text-slate-300">
        {paragraphs.map((paragraph) => (
          <p key={paragraph} className="whitespace-pre-line">{paragraph}</p>
        ))}
      </div>
    </div>
  );
}

export default Commissioner;
