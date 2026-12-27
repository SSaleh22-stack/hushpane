'use strict';
// The sounds for notifications that the user can choose. They are not files: the browser part of
// the app makes them from a few pure tones. Their names are also in settings.js of the app itself.

// What each kind of tone is made of: [times the frequency, loudness, times the length].
const RINGS = {
  bell: [[1, 1, 1], [2.01, .35, .7], [2.76, .4, .45], [5.4, .18, .2]],
  glass: [[1, 1, 1], [2.32, .3, .5], [4.25, .12, .3]],
  string: [[1, 1, 1], [2, .5, .6], [3, .25, .4], [4, .12, .3]],
  bar: [[1, 1, 1], [3.93, .3, .25], [9.2, .06, .1]],
  plain: [[1, 1, 1], [2, .08, .6]],
};

// Each tone: [frequency, start, length], and the frequency that it slides to. Times are in
// seconds. loud was measured, so that all of them are equally loud. rise is how long a tone
// takes to begin.
const SOUNDS = {
  bell: { ring: 'bell', loud: .24, rise: .004, tones: [[880, 0, 1.5]] },
  chime: { ring: 'bell', loud: .22, rise: .004, tones: [[1046.5, 0, .7], [784, .17, 1.2]] },
  drop: { ring: 'plain', loud: .53, rise: .006, tones: [[480, 0, .16, 1250], [620, .13, .2, 1600]] },
  glass: { ring: 'glass', loud: .2, rise: .003, tones: [[1568, 0, .6], [2093, .09, .9]] },
  harp: { ring: 'string', loud: .17, rise: .004, tones: [[523.25, 0, .8], [659.25, .08, .8], [783.99, .16, .8], [1046.5, .24, 1.1]] },
  knock: { ring: 'bar', loud: .56, rise: .002, tones: [[392, 0, .16], [392, .15, .2]] },
  soft: { ring: 'plain', loud: .27, rise: .05, tones: [[523.25, 0, .6], [698.46, .2, .9]] },
  wood: { ring: 'bar', loud: .32, rise: .003, tones: [[659.25, 0, .4], [987.77, .12, .6]] },
};

// Puts one of them into this part of the browser. Returns the tone that ends last.
function drawSound(context, { ring, loud, rise, tones }) {
  let last = null;
  let latest = 0;
  for (const [frequency, at, length, slide] of tones) {
    for (const [times, share, stay] of RINGS[ring]) {
      const start = context.currentTime + .02 + at;
      const end = start + rise + length * stay;
      const tone = new OscillatorNode(context, { frequency: frequency * times });
      const volume = new GainNode(context, { gain: 0 });
      if (slide) {
        tone.frequency.setValueAtTime(frequency * times, start);
        tone.frequency.exponentialRampToValueAtTime(slide * times, start + rise + length * .5);
      }
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(loud * share, start + rise);
      volume.gain.exponentialRampToValueAtTime(loud * share / 1000, end);
      volume.gain.linearRampToValueAtTime(0, end + .01);
      tone.connect(volume).connect(context.destination);
      tone.start(start);
      tone.stop(end + .02);
      if (end > latest) [last, latest] = [tone, end];
    }
  }
  return last;
}

let playing = null;
// A new one takes the place of one that is still heard. The part of the browser that plays it is
// closed when it ends: an open one would keep the PC awake.
function playSound(name) {
  if (!Object.hasOwn(SOUNDS, name)) return;
  const stop = (context) => { if (context && context.state !== 'closed') context.close(); };
  stop(playing);
  const context = new AudioContext();
  playing = context;
  drawSound(context, SOUNDS[name]).onended = () => stop(context);
}
