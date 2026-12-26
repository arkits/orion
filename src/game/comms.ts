import type { Audio, Radio } from '../audio/audio.ts';

/** What is said, for the caption that goes with the voice. */
const TEXT: Record<Radio, string> = {
  wingReady: 'On your wing. Lead the way.',
  wingEngage: "Weapons free. I'll take the one on the right.",
  wingKill: 'Splash one.',
  wingHit: "I'm hit! I'm hit!",
  wingBreak: 'One on your tail. Break!',
  wingGood: 'Nice shooting.',
  wingDown: "That's it for me. Finish the job.",
  wingClear: "Sky's clear. Good flying.",
  foeHello: "That's a pretty ship. Shame about it.",
  foeDrop: 'Cut your engines and dump the cargo.',
  foeTaunt: 'You picked the wrong orbit, friend.',
  foeDown: 'No, no, no!',
  foeAce: "So you're the one they sent.",
  foeRally: 'All of you, on that one!',
  helpCall: 'Mayday, mayday. Raiders on us. Anyone out there, please respond.',
  helpLost: "We're losing hull. We can't hold!",
  helpThanks: 'You saved us. Sending credits your way.',
  helloPilot: 'Hello there, pilot. Nice ship.',
  clearIn: 'Traffic control. You are cleared to approach.',
  clearOut: 'Cleared for departure. Fly safe.',
  allShips: 'All ships. Raiders reported in this sector.',
  raceGo: 'Course is live. Go, go, go!',
  raceWin: "Clean run. That's one for the board.",
  wingForm: 'Forming up on you.',
  wingFree: 'Weapons hot. Going in.',
  wingTarget: 'Copy. Hitting your target.',
  wingHold: "No room for two in there. I'll wait up top.",
  wingHired: "You've hired well. Let's fly.",
  mateReady: 'Right beside you, boss.',
  mateEngage: 'I see them. Breaking to engage.',
  mateKill: 'Got one.',
  mateHit: "I'm taking fire here!",
  mateBreak: 'Behind you! Break, break!',
  mateGood: 'Not bad at all.',
  mateDown: "Ship's done. I'm punching out.",
  mateClear: "That's the last of them.",
  mateForm: 'Back on your wing.',
  mateFree: 'Finally. Cutting loose.',
  mateTarget: 'On your target.',
  mateHold: "You go play in the rocks. I'll be up here.",
  mateHired: "Money's good, I'm yours. Where to?",
  lawHail: 'System patrol. Cut your speed and hold for a scan.',
  lawFound: "Undeclared cargo. We're taking it, and you're paying the fine.",
  lawClear: "You're clean. Move along.",
  lawBribe: "I didn't see a thing. Get out of here.",
  lawInsult: 'Did you just try to bribe me? Weapons hot!',
  lawRun: "They're running! All units, stop that ship!",
  lawLost: "We've lost them. Stand down.",
  lawThanks: "Good call, pilot. We'll take it from here.",
  foeDeal: 'One freighter. Leave us one, and the rest go free.',
  foeTake: 'Smart. Pleasure doing business.',
  foeNoDeal: 'Then we take them all!',
  foeOffer: "That box you picked up. I'll pay you double for it.",
  convoyReady: "Convoy's formed up. Stay close, pilot.",
  convoyChoice: 'Two ways through. The long lane, or straight through the rocks. Your call.',
  convoyHit: "They're all over us! Get them off!",
  convoyLost: "We've lost one. Keep moving!",
  convoyHurt: "She's hurt, she can't keep up. Do we wait?",
  convoyDone: "We made it. You've earned every credit.",
  convoySold: "You gave them one of mine. I won't forget that.",
};

export interface Caption {
  who: string;
  text: string;
  tone: 'friend' | 'foe' | 'civil';
  at: number;
  life: number;
}

interface Waiting {
  line: Radio;
  who: string;
  urgent: boolean;
  until: number;
}

const tone = (line: Radio): Caption['tone'] =>
  line.startsWith('foe') ? 'foe' : /^(wing|mate)/.test(line) ? 'friend' : 'civil';

/** Lines every wingman has, whichever of the two voices they speak with. */
export type WingLine = Extract<Radio, `wing${string}`>;
export type Voice = 1 | 2;
export const inVoice = (line: WingLine, voice: Voice): Radio =>
  voice === 2 ? (line.replace('wing', 'mate') as Radio) : line;

/** The radio: one voice at a time, each with a caption. */
export class Comms {
  caption: Caption | null = null;
  private queue: Waiting[] = [];
  private readonly heard = new Map<Radio, number>();

  constructor(private readonly audio: Audio) {}

  /** `gap` keeps a line from coming round again too soon, in seconds. */
  say(line: Radio, who: string, time: number, { urgent = false, gap = 20 } = {}): void {
    if (time - (this.heard.get(line) ?? -999) < gap) return;
    if (this.queue.some((q) => q.line === line)) return;
    this.queue.push({ line, who, urgent, until: time + 5 });
    this.heard.set(line, time);
  }

  update(time: number): void {
    if (this.caption && time - this.caption.at > this.caption.life) this.caption = null;
    this.queue = this.queue.filter((q) => q.until > time);
    const next = this.queue.find((q) => q.urgent) ?? this.queue[0];
    if (!next) return;
    if (this.caption && !next.urgent && time - this.caption.at < 1.6) return;
    if (this.audio.radio(next.line, next.urgent) === 'busy') return;
    this.queue.splice(this.queue.indexOf(next), 1);
    const text = TEXT[next.line];
    this.caption = {
      who: next.who,
      text,
      tone: tone(next.line),
      at: time,
      life: 1.8 + text.length * 0.055,
    };
  }

  clear(): void {
    this.queue = [];
    this.caption = null;
    this.heard.clear();
  }
}
