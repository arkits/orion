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
  line.startsWith('foe') ? 'foe' : line.startsWith('wing') ? 'friend' : 'civil';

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
