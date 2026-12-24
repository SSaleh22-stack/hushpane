'use strict';
// Files from Windows: choose the one chat they go to. The app itself opens the chat and puts
// the files there; the user presses send inside the chat.

const place = $('place');
const oneChat = new ChatList(place, { most: 1, notReady: 'then send the file to Hushpane again', changed: () => drawPlace() });
let sharing = null; // what the app says about the files

const fileCount = (count) => (count === 1 ? 'File' : `${count} files`);

function drawPlace() {
  const { busy = false, problem = '', refused = '' } = sharing ?? {};
  put($('place-note'), oneChat.picked.size ? '1 chat chosen' : 'Choose a chat');
  put($('place-start'), busy ? 'Opening…' : problem ? 'Try again' : 'Open the chat');
  $('place-start').disabled = busy || Boolean(refused) || !oneChat.picked.size;
}

// opened: this screen has just come to the front.
function renderShare(state, opened) {
  const before = sharing;
  ({ sharing } = state);
  if (!sharing) {
    if (before) {
      oneChat.forget();
      $('files').replaceChildren();
    }
    return;
  }
  const { files, note, refused, problem } = sharing;
  put($('share-title'), refused ? 'Nothing to send' : `Choose a chat for ${files.length === 1 ? 'this file' : `${files.length} files`}`);
  put($('files-title'), refused ? 'Files' : fileCount(files.length));
  fill($('files'), 'file', files.map((file, i) => ({ ...file, id: `${i} ${file.name}` })), (row, file) => {
    put(row.querySelector('.private'), file.name);
    put(row.querySelector('small'), file.about);
  });
  put($('files-note'), note);
  $('files-problem').hidden = !problem && !refused;
  put($('files-problem').querySelector('b'), problem ? `The ${files.length === 1 ? 'file was' : 'files were'} not added.` : '');
  put($('files-problem').querySelector('span'), problem ? ` ${problem}` : refused);
  drawPlace();
  if (state.current !== 'share') return; // the chat is in front now, for the files
  if (opened) oneChat.open(Boolean(before));
  else oneChat.update();
}

$('share-cancel').addEventListener('click', () => app.cancelFiles());
place.addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = place.querySelector('.error');
  const [chat] = oneChat.picked;
  error.textContent = '';
  try {
    const result = await app.placeFiles(oneChat.account, chat);
    error.textContent = result.error ?? '';
  } catch {
    error.textContent = 'Something went wrong. Please try again.';
  }
});
