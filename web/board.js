// The talking board: a few big buttons that say a phrase, or spell one out letter by letter.
// Six at a time, because simulated people pressed the wrong one far less than with twelve (benchmarks/web_select.py).
// Every button does one thing when clicked, and the eyes press it by clicking it (live.js).

const PHRASES = ["I am in pain", "I am thirsty", "I need the bathroom", "I am hungry", "Please come here"];
const GROUPS = ["ABCDE", "FGHIJ", "KLMNO", "PQRST", "UVWXY", "Z.?,'"];
export const HOME = ["Yes", "I need help", "No", "More phrases", "Spell a word", "Pause"]; // the demo draws these too

/** root needs an .out line for the message and a .keys grid. recenter: what that button does. camera: is it on? */
export function makeBoard(root, { recenter, camera }) {
  const out = root.querySelector(".out"), wipe = root.querySelector(".wipe"), keys = root.querySelector(".keys"), speech = window.speechSynthesis;
  let text = "", spelled = ""; // the message, and the part of it that was spelled out
  let wiped = null; // both, from before the last Clear

  /** Speak with a voice that is on this device: some browsers offer others that send the words to a server. */
  function speak(words) {
    if (!words || !speech) return;
    const near = speech.getVoices().filter((v) => v.localService), voice = near.find((v) => v.default && v.lang.startsWith("en")) ?? near.find((v) => v.lang.startsWith("en"));
    if (!voice) return void (root.querySelector(".mute").hidden = false);
    const said = Object.assign(new SpeechSynthesisUtterance(words), { voice, lang: voice.lang });
    speech.cancel();
    speech.speak(said);
  }
  speech?.getVoices(); // some browsers only start loading them when asked

  function write(words) {
    [text, wiped] = [words, null];
    out.textContent = text || "Your message appears here.";
    out.classList.toggle("empty", !text);
    [wipe.textContent, wipe.disabled] = ["Clear", !text];
  }

  // Eyes slip, so a cleared message can be brought back.
  wipe.onclick = () => {
    if (wiped) {
      const [words, letters] = wiped;
      write(words);
      spelled = letters;
      return;
    }
    const before = [text, spelled];
    speech?.cancel();
    write(spelled = "");
    [wiped, wipe.textContent, wipe.disabled] = [before, "Undo", false];
  };

  /** buttons: [label, action, class]. */
  function lay(buttons) {
    keys.classList.toggle("many", buttons.length > 6);
    keys.replaceChildren(...buttons.map(([textContent, onclick, className = ""]) => Object.assign(document.createElement("button"), { type: "button", textContent, onclick, className })));
  }

  const type = (words) => { write(words); spelled = text; };
  const spaced = (words) => (words && !words.endsWith(" ") ? `${words} ` : words);
  /** A phrase takes the place of the last phrase, but never of anything spelled out. */
  const phrase = (p) => [p, () => { write(spaced(spelled) + p); speak(p); }];
  const home = () => lay([...HOME.slice(0, 3).map(phrase), [HOME[3], more, "go"], [HOME[4], () => { type(spaced(text)); spell(); }, "go"], [HOME[5], pause, "go"]]);
  const more = () => lay([...PHRASES.map(phrase), ["Back", home, "go"]]);
  const spell = () => lay([...GROUPS.map((g) => [[...g].join(" "), () => letters(g)]), ["Speak", () => speak(text), "go"], ["Space and delete", edit, "go"]]);
  const letters = (group) => lay([...[...group].map((l) => [l, () => { type(text + l); spell(); }]), ["Back", spell, "go"]]);
  const edit = () => lay([["Space", () => { type(`${text} `); spell(); }], ["Speak", () => speak(text)], ["Delete", () => type(text.slice(0, -1))],
    ["More letters", spell, "go"], ["Back to phrases", home, "go"]]);
  // Eyes can't help landing on things, so there has to be a place to rest.
  const pause = () => lay([["Go on", home, "go"], ...(camera() ? [["Recenter", recenter]] : [])]);

  write("");
  return { home, quiet: () => { speech?.cancel(); type(""); } };
}
