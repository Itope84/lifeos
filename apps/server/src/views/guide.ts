/** How the page is written, and the parts there are: the same for a view and a live block in a chat. */
const HTM = `htm: components are <\${Name} prop=\${x}>…<//>, class not className, style as a string or an object. Break screens into small components so hooks (useState, useEffect, useRef, useMemo) sit in components, never inside view()'s callback, a condition or a loop. Give list items a key.

`;
const PARTS = `Functions: act(id, inputs, {undo:[id, inputs]}) · read(id, inputs) → {state:'ok'|'failed'|'denied', data, message} · refresh(...reads) · save({…}, words) · suggest(key, value, text) · chat(id, {key, title, about}) · openLink(id, inputs) · haptic('light'|'medium'|'rigid'|'tick'|'success') · awake(on) · img('poster', {file}) for an <img src>.
Words: money({amount,currency} or pence, {pence, sign, short}) · day · month · time · when · ago · days(date) from today · ymd(date) · plural(n,'job') · clamp.
Hooks: useLive(value) → [shown, setNow] (yours until the app's catches up) · useNow(ms) · useSize() → [ref, width].

Parts:
- Icon {name, size, weight:'fill'|'regular'|'duotone'|'bold', color}. Write each icon's name as a quoted string somewhere in the file.
- Button {onPress, tone:'main'|'quiet'|'danger', big, wide, round, icon, label, disabled}
- Tile {icon, title, sub, on, onPress(next), color}: on/off square; onPress returns act(…)
- Fill {value, min, max, step, icon, label (say: its name for VoiceOver when you show no label), format, vertical, height, color, onCommit(v), live}: drag anywhere on it, like Control Centre
- Stepper {value, step, min, max, unit, format, big, onChange, label}
- Check {on, label, sub, right, onPress(next)} · Segments {options:[[key,label]], value, onChange, label}
- Ring {value 0-1, size, width, color} with children in the middle · Bar {value 0-1, color} · Num {value, format} counts to its new value
- Line {series:[{points, color, dashed, area}], labels, format, height, zero, mark:{at}, onScrub, bubble(i)}
- Treemap {items:[{id,value,label}], height, color(item), onPress} with a child (item,{w,h}) => …
- Sheet {open, onClose, title} · Deck {item, id, left:{label,icon}, right:{label,icon}, onLeft, onRight} · Hold {onDone, ms, big, icon}: press and hold · Empty {icon, title, text} · Need {read, what, height}
Classes: .screen .stack(.loose .tight) .row(.top) .grow .center .grid(--min) .scroll (sideways strip) .card .chip(.tint) .btn · type: .hero .big .title .head .note .caps .num .dim .faint .tint .green .amber .red .clip .lines2 · .appear.
Variables: --tint --onTint --soft (tint wash) --bg --card --fill --fill2 --ink --ink2 --ink3 --ink4 --rule --green --amber --red --r --spring --ease --round.

You can write your own CSS and SVG freely, and should when the job wants something the parts don't have. Keep the tokens so it still belongs.

`;

/**
 * What an agent needs to know to make a view: `life lifeos view_guide`. Read once per chat, so it can be full; the
 * per-message header only points at it.
 */
export const VIEW_GUIDE = `# Making a view

A view is a small live app for ONE job, on the person's phone. They open it, do the job in a few seconds, and put the phone away. It is not a report, a dashboard, or a web page. You write two files in the view folder (the header says where): recipe.json (what it reads and may do) and view.html (the screen). LifeOS runs the reads and actions; the page has no network at all.

## Order of work
1. Work out the job. Where are they, what's in their other hand, how long do they have, what is the one thing they need to see or press? Name it in one line. If the request is vague, choose the likeliest job yourself; don't ask unless you truly can't start.
2. \`life lifeos view_apps\` lists what every app offers views; \`life lifeos view_apps '{"app":"lifeos","find":"task"}'\` narrows it; \`'{"app":"lifeos","op":"task_add"}'\` shows one with its arguments. Then look at real answers: \`life lifeos view_read '{"app":"lifeos","op":"calendar","args":{"days":7}}'\`. Never guess a field name.
3. Choose the shape (below) before writing any code. Sketch it in your head at 393 × 852 points: what's in the thumb's reach, what's the biggest thing.
4. Write both files. Then \`life lifeos view_check '{}'\`: it draws the view on real data, light and dark, and returns problems and picture paths. OPEN THE PICTURES with your file tool and look hard. Fix, check again. Use steps to try it: \`'{"steps":[{"tap":"Kitchen"},{"drag":"Brightness","to":0.7}]}'\`. For states the data isn't in now (empty, over budget, everything off), put {"reads":{"<name>":<data>}} in sample.json and pass "sample":true. Reads with "ask" only answer from sample.json here.
5. \`life lifeos view_ready '{"note":"What it does, or what changed, in one short line"}'\` hands it over. It then appears on the phone for them to try and keep. Finish with one or two plain sentences: no tour of features, no headings. If something they asked for can't be done, say so in the sentence.

## Shapes: pick by the job, not by the data
- **One big control** (dimming a room, a timer, a rest clock): fills the screen, works without looking. Use \`.screen\` (never scrolls).
- **One thing at a time** (triage, choosing, cooking steps, a workout set): a Deck or a single card, with next/previous. The rest is out of sight.
- **A question** ("can we afford it?"): the answer in words at the top, in large type, the inputs under it, and it changes as you drag.
- **A place** (a house, a shop): laid out as it is in life (rooms, aisles), not alphabetically.
- **A map of sizes** (a portfolio, spending): a Treemap; tap to open one.
- **A line over time** (a forecast, a week): something to run a finger along.
- **A checklist** (packing, shopping): big rows, done ones sink, progress shown.
Lists of equal white cards with small grey text are the default everyone falls into. Don't. If two sections matter equally, you have two views; choose one and tuck the other behind a tap (Sheet).

## Looking right
- One hero per screen, at least twice the size of anything else. Everything else quiet.
- Bottom half = things to press. Top = things to read. Nothing under 44 points tall if it can be tapped; the main control 60 to 90.
- Few words. Labels a person would say aloud. Sentence case. No "Dashboard", "Overview", "Manage", no subtitle explaining the screen, no emoji.
- Colour comes from the tint (choose one that suits the subject) and carries meaning: tint = on or chosen, --amber = needs a look, --red = wrong. Never hard-code hex for text or surfaces; both light and dark must work. A lit lamp can use its real colour.
- Numbers use .hero / .big / .num and always have units. Money through money(). Dates through when(), day(), time().
- Motion shows cause: things grow, slide or fill from where you touched. The kit does this. Add nothing that moves by itself.
- Space over lines: separate with gaps, not borders. Don't put cards inside cards.
- Use the .screen layout for anything used in the moment. Scroll only for reading and lists.

## Behaving right
- Show a tap at once, then let the truth correct it (Tile, Fill, Check and useLive do it). act() returns {status, message}; "done" | "waiting" | "practice" | "refused" | "failed". LifeOS itself shows messages, confirmations and undo above the view, so don't draw your own toasts or "are you sure".
- Give undo wherever there is an opposite: act('move', {id, to:'archive'}, {undo: ['move', {id, to:'inbox'}]}).
- A read can fail while others work. Wrap each part in <\${Need} read="house" what="the house">\${(house) => …}</\${Need}>. Say what is missing; never show zero, "all done" or an empty list for something you couldn't read. Live things (locks, who's home, lights) use "onFail":"blank"; slow-moving ones (a budget) "last".
- Empty is its own designed state: say what it means and what to do.
- Keep the person's own record with save({…}) (ticks, position, a chosen tab), read back as state. This chat hears where each value ended up when they next write here; give it words where the value alone would mean little: save({ target: 90 }, 'target 90 kg'). Anything that belongs to an app goes to the app through an action, never only into state.
- If they correct a guess of yours (they always lower the target, always skip a store), offer to remember it: suggest('restSeconds', 90, 'Rest 90 seconds between sets'). They say yes or no; it arrives in prefs. Never store it silently.
- Timers: count from a saved start time (Date.now()), not ticks, so it's right after the phone sleeps. awake(true) while hands are busy, awake(false) after.
- Never invent data. Never compute money or health advice the app already computes: read its answer.

## recipe.json
{
  "name": "Bedtime",                       // up to 40 characters, what they'd call it
  "job": "Turn the house down from bed",   // the one line from step 1
  "icon": "moon-stars",                    // a Phosphor icon name (phosphoricons.com)
  "tint": "#5b5fc7",
  "reads": {
    "house":    { "app": "<a home app>", "op": "get_house", "every": 20, "onFail": "blank" },
    "calendar": { "app": "lifeos", "op": "calendar", "args": { "days": 7 }, "onFail": "last" },
    "job":      { "app": "<a jobs app>", "op": "job", "args": { "id": "$id" }, "ask": true }   // takes a value: only when the page calls read('job', {id})
  },
  "actions": {
    "light": { "app": "<a home app>", "op": "set_light", "args": { "id": "$id", "brightness": "$level" }, "then": ["house"] }
  },
  "links": { "films": { "label": "Open the film", "url": "https://example.com/films/$id" } },
  "chats": {
    "pack": { "label": "Prepare the application pack", "message": "Let’s prepare the application pack for this." }
  },
  "private": false                         // true blurs its picture in the gallery (money and health)
}
- "$name" stands for a whole value the page passes. Built in: $today, $today+7, $today-30, $month, $month-1, $now. A value the page leaves out is left out of the call.
- every: seconds between refreshes while on screen, 15 or more. Leave it out if it only needs reading on open.
- then: the reads an action changes.
- Fix as much as you can in args ("to": "archive") and take only what varies from the page.
- Small changes that are easy to put back run on the tap; others show the person a confirmation with the real values; deleting, sending, buying, trading and access never run from a view (use a link to the app). view_apps says which is which.

## Buttons that open a chat
When the next step needs thinking, writing or back and forth (draft a cover letter, plan this trip, why is this so high?), give the view a button that opens a chat for it. Each chat stands alone, so a long one about one job costs the others nothing. You decide what each button says and does; LifeOS opens the chat over the view and sends the message as the person, only ever on their tap. Not for a thing the view can do itself with an action, and usually one per item, no more than two.
In recipe.json, "chats" names each button:
- label: what it does, in a few words. LifeOS shows it to the person, and it names the chat if the page gives no title.
- message: what's said, as the person would say it. "{name}" is filled in from what the page passes: "Compare {a} with {b}". Leave it out to open the chat with nothing said.
- "send": false leaves the message in the box for them to change first. Use it when they'd likely add something; otherwise it's sent on the tap.
- chat: "item" (the default) is one chat for each thing, found by the key the page passes, and shared by all the buttons for that thing. "one" is a single chat for this button. "new" starts another each time.
- "again": true says it on every tap (a daily "Plan today"). Without it the same words are said once in a chat, and tapping again just opens it.
In the page: onPress=\${() => chat('pack', { key: job.id, title: \`\${job.company}: \${job.role}\`, about: job })}. key: the thing's own id, always the same for the same thing. title: what the chat is called. about: everything the view knows that the chat will need (ids too, so it can look things up in the app): it's handed over as data, so don't put it in the message.
view() also gets chats: chats[job.id] is {title, last, busy, updatedAt} once that thing has a chat. Let the button say so: "Open the chat", or "Working on it" while busy.
The view's chats share a notebook, kept by the agents in them: a first note for what they should all know, and sub-notes for anything long or about one thing. They have no pages, so when a message wants something written to read or edit, ask for a note ("…in a note I can edit"), and leave how to split them to that chat. The person opens the notebook from the view's chats. In a view's own words to you, "a chat for each job" means this.

## view.html
Just your <style> (optional) and one <script>. No <html>, no imports, no external anything. Preact with htm templates; every name below is already global.

<script>
view(({ data, status, state, prefs, chats, mode }) => html\`
  <div class="screen">
    <\${Need} read="house" what="the house">\${(h) => html\`
      <h1>\${h.people.filter((p) => p.where === 'home').length ? 'Someone’s home' : 'Empty house'}</h1>
      …\`}</\${Need}>
  </div>\`);
</script>

${HTM}The top of the page is covered by LifeOS's own bar (back, name, menu) and the bottom by the home indicator; #app and .screen already leave room (--top, --bottom). Don't repeat the view's name as a heading.

${PARTS}## Changing one
The files in the view folder are the ones in use. Change only what was asked; keep names, state keys and prefs so nothing they've saved is lost (view_ready refuses a version that drops a saved entry; \`life lifeos view_state\` shows what's saved). If they pointed at a part, the message says which. Then check and view_ready again.

Examples to read for quality, not to copy the layout: \`life lifeos view_example '{"id":"needs"}'\` (also: STARTER_IDS).
`;

/** Making a live block for a chat: `life lifeos block_guide`. */
export const blockGuide = () => `# Making a live block

A live block is a small interactive piece inside this chat, in a reply or a page: something better touched than read. Choosing between options, a budget or calculation with sliders, a plan to reorder or tick, a picker, a tracker, a diagram you can poke. What they set is saved at once, is there on every device, and reaches you with their next message. If a table, a card, a checklist or one input would do, use that instead. A screen they'd open again and again on its own is a view (view_new).

## Order of work
1. Decide the one thing they'll do in it, and what you need back.
2. Write blocks/<name>/view.html in the chat folder (a short plain name: trip-budget). Add blocks/<name>/recipe.json only for a title or colour, or to use an app.
3. \`life lifeos block_show '{"name":"trip-budget"}'\` draws it at a phone chat's width, light and dark, on real data, and shows it if it holds up. OPEN THE PICTURES it names with your file tool and look hard; fix and run it again. Try it with steps: \`'{"name":"trip-budget","steps":[{"tap":"Tuesday"},{"drag":"Hotel","to":0.7}]}'\`. Other options: "try":true (draw without showing), "data" (what the fence will pass), "state" (draw as if this were set), "sample":{"<read>":<data>}.
4. Place it with a fence on its own lines, once, where it belongs:
\`\`\`block trip-budget
{"nights": 4}
\`\`\`
The JSON is optional and arrives as given: use it for content you may want to change without touching the code. Then one or two plain sentences. Don't describe the controls.

## What they set
- save({ hotel: 120 }, 'hotel £120 a night') keeps it; it comes back as state. The words are how you'll hear it: give them whenever the value alone would mean little to you (ids, indexes). Save on every change, no Save button.
- Start from state, then given, then your own default: state.hotel ?? given?.hotel ?? 100. Use names that will still make sense later.
- You're told where things ended up with their next message, not each move. \`life lifeos block_state '{"name":"…"}'\` reads everything set; \`block_set '{"name":"…","state":{"hotel":150}}'\` changes it for them when they ask you to.
- When the point is to hand you a decision, end with one Button: onPress=\${() => send('Use these: hotel £120 a night, Tuesday')}. It goes into the chat as their message at once, so write it as they'd say it, with the values in it. One per block at most, and none if there's nothing for you to do next.
- Changing a block later: edit the same files and run block_show. Keep the same names in state: a version with no place for something they've set isn't shown. Don't make a second block for a change to the first.

## Looking right in a chat
- It sits in the reading column, about 353 points wide on a phone and up to about 700 on a computer, on the chat's own background. No outer card or background around the whole thing, no title repeating the sentence above it. Group with space; use .card for one thing that stands out.
- Under about 500 points tall. If it needs more, show less at once (Segments, a Sheet, which opens in place).
- Don't use .screen or 100vh, position: fixed, or anything that scrolls up and down inside. Sideways strips (.scroll) and sideways drags are fine; an up-and-down drag fights the chat's scrolling, so avoid vertical Fill.
- One main thing, large; everything else quiet. Anything tapped at least 44 points tall. Few words, sentence case, no emoji, numbers with units.
- Colours only from the variables, never hex for text or surfaces, and never a background on html or body: the chat may be light or dark.

## Using an app
Optional. recipe.json, every part optional: { "name": "Trip budget", "tint": "#2f7d6b", "reads": {…}, "actions": {…}, "links": {…} }. The page names a read or action from it; LifeOS runs it as them.
  "reads": { "week": { "app": "lifeos", "op": "calendar", "args": { "days": 7 }, "onFail": "last" }, "find": { "app": "<a jobs app>", "op": "job", "args": { "id": "$id" }, "ask": true } }
  "actions": { "add": { "app": "lifeos", "op": "task_add", "args": { "text": "$text" }, "then": [] } }
"$name" is a whole value the page passes; $today, $today+7, $month, $now are built in. "ask": true for a read that takes a value or is slow. "every": seconds between refreshes, 15 or more. \`life lifeos view_apps\` lists what each app offers and how it runs (at once, or asking first); \`life lifeos view_read '{"app":"…","op":"…","args":{}}'\` shows a real answer. Never guess a field name. Anything that belongs to an app (a task, a light, an event) goes there through an action, not only into state. LifeOS draws confirmations, messages and undo itself, so you don't. Data you already have in the chat goes in the page or the fence; don't add a read for it.

## view.html
Just your <style> (optional) and one <script>. No <html>, no imports, no network. Preact with htm; every name below is already global.

<script>
view(({ state, given, data, status }) => {
  const nights = given?.nights ?? 4;
  const hotel = state.hotel ?? 100;
  return html\`<div class="stack">
    <div><p class="note">Total for \${plural(nights, 'night')}</p><div class="hero">£\${hotel * nights}</div></div>
    <\${Fill} label="Hotel" icon="bed" min=\${40} max=\${300} step=\${5} value=\${hotel} format=\${(v) => '£' + v}
      onChange=\${(v) => save({ hotel: v }, 'hotel £' + v + ' a night')} />
    <\${Button} tone="main" wide onPress=\${() => send('Use a hotel budget of £' + hotel + ' a night')}>Use this</\${Button}>
  </div>\`;
});
</script>

${HTM}${PARTS.replace(
  'for an <img src>.',
  "for an <img src> · file('photos/lisbon.jpg') for a picture saved in this chat's folder, as an <img src> · send(text).",
).replace(' · suggest(key, value, text) · chat(id, {key, title, about})', '')}`;
