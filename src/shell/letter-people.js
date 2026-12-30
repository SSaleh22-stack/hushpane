'use strict';
// Who an email can go to: while the user types in To, Cc or Bcc, people from earlier emails
// show below the field. The app finds them (see people.js there), this only shows them.

const PEOPLE_FIELDS = [$('letter-to'), $('letter-cc'), $('letter-bcc')];
let peopleAsk = null; // the field where the user types: { field, turn }
let peopleShown = null; // the list: { field, start, end, people }
let peopleTurn = 0;

function closePeople() {
  peopleAsk = null;
  peopleShown = null;
  if ($('letter-people').matches(':popover-open')) $('letter-people').hidePopover();
  $('letter-people').replaceChildren(); // so no names stay behind
  for (const field of PEOPLE_FIELDS) {
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-activedescendant');
  }
}

const chosenPerson = () => $('letter-people').querySelector('[aria-selected="true"]');
function choosePerson(option) {
  for (const one of $('letter-people').children) one.setAttribute('aria-selected', String(one === option));
  if (option) peopleShown.field.setAttribute('aria-activedescendant', option.id);
  else peopleShown.field.removeAttribute('aria-activedescendant');
  option?.scrollIntoView({ block: 'nearest' });
}

async function askPeople(field) {
  const turn = peopleTurn += 1;
  peopleAsk = { field, turn };
  const others = PEOPLE_FIELDS.filter((one) => one !== field).map((one) => one.value).join();
  const found = await app.suggestPeople(field.value, field.selectionStart, others).catch(() => null);
  if (peopleAsk?.turn !== turn) return; // something else was typed, or the list was closed
  if (!found?.people.length) {
    closePeople();
    if (found?.typed) peopleAsk = { field, turn }; // more people can still come in
    return;
  }
  const before = peopleShown && chosenPerson()?.dataset.item;
  peopleShown = { field, ...found };
  fill($('letter-people'), 'letter-person', found.people.map((one) => ({ ...one, id: one.address })), (option, { name, address }) => {
    option.id = `person ${address}`.replace(/\s/g, '-');
    drawFace(option.querySelector('.face'), name || address);
    put(option.querySelector('b'), name || address);
    put(option.querySelector('small'), name ? address : '');
  });
  if (!$('letter-people').matches(':popover-open')) $('letter-people').showPopover({ source: field });
  field.setAttribute('aria-expanded', 'true');
  // Someone who typed a whole address wants that one, and not a longer one that starts like it.
  const isWhole = /@[^\s@]+\.[^\s@]{2,}$/.test(found.typed);
  const options = [...$('letter-people').children];
  choosePerson(options.find((option) => option.dataset.item === before) ?? (isWhole ? null : options[0]));
}

// More people came in while the user was typing.
function refreshPeople() {
  if (peopleAsk && document.activeElement === peopleAsk.field) askPeople(peopleAsk.field);
}

function takePerson(option) {
  const { field, start, end, people } = peopleShown;
  const { text } = people.find(({ address }) => address === option.dataset.item);
  closePeople();
  field.focus();
  field.setSelectionRange(start, end);
  document.execCommand('insertText', false, `${text}, `); // unlike a new value, this can be undone
  field.scrollLeft = field.scrollWidth;
}

for (const field of PEOPLE_FIELDS) {
  field.addEventListener('input', () => askPeople(field));
  field.addEventListener('blur', closePeople);
  field.addEventListener('keydown', (event) => {
    const { key, ctrlKey, altKey, shiftKey, isComposing } = event;
    if (!peopleShown || isComposing || ctrlKey || altKey) return;
    const options = [...$('letter-people').children];
    const at = options.indexOf(chosenPerson());
    if (key === 'ArrowDown') choosePerson(options[(at + 1) % options.length]);
    else if (key === 'ArrowUp') choosePerson(options.at(at < 0 ? -1 : at - 1));
    else if (key === 'Escape') closePeople();
    else if ((key === 'Enter' || (key === 'Tab' && !shiftKey)) && at >= 0) takePerson(options[at]);
    else return;
    event.preventDefault();
    event.stopPropagation(); // Escape only closes the list, not the email
  });
}
$('letter-people').addEventListener('mousedown', (event) => event.preventDefault()); // the field stays in use
$('letter-people').addEventListener('click', ({ target }) => {
  const option = target.closest('[role="option"]');
  if (option && peopleShown) takePerson(option);
});
