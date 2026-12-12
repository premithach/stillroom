const byId = id => document.getElementById(id);
const elements = Object.fromEntries([
  'library', 'breadcrumb', 'transcript-meta', 'turns', 'messages', 'welcome',
  'chat-scroll', 'question', 'send', 'status', 'composer', 'workspace',
  'toggle-transcript', 'transcript-panel', 'upload-dialog', 'upload-form',
  'open-upload', 'close-upload', 'title', 'transcript-file', 'upload-error', 'submit-upload',
  'audio-options', 'audio-help', 'audio-file', 'audio-status', 'transcribe', 'transcript-text', 'download-transcript',
].map(id => [id, byId(id)]));

let meeting;
let selection = 0;
let audioBusy = false;
let audioLimit = 0;
const conversations = new Map();
const pending = new Set();

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content) element.textContent = content;
  if (className) element.className = className;
  return element;
}

async function api(path, data) {
  const response = await fetch('/api/meetings' + path, data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Request failed.');
  return payload;
}

function showTranscript(show) {
  elements['transcript-panel'].hidden = !show;
  elements.workspace.classList.toggle('collapsed', !show);
  elements['toggle-transcript'].setAttribute('aria-expanded', String(show));
}

function cite(turn) {
  showTranscript(true);
  const target = byId('turn-' + turn.id);
  elements.turns.querySelector('.selected')?.classList.remove('selected');
  target.classList.add('selected');
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest' });
}

function appendMessage(entry) {
  if (entry.question) {
    elements.messages.append(node('div', entry.question, 'message ask'));
    return;
  }
  const { heading, message, sources } = entry;
  const item = node('article', '', 'message');
  item.append(node('h2', heading));
  if (message) item.append(node('p', message));
  for (const source of sources || []) {
    const quote = node('blockquote');
    quote.append(node('strong', source.speaker + ' · '), document.createTextNode(source.body + ' '));
    const citation = node('button', source.timestamp, 'cite');
    citation.type = 'button';
    citation.setAttribute('aria-label', 'Show ' + source.speaker + ' at ' + source.timestamp);
    citation.addEventListener('click', () => cite(source));
    quote.append(citation);
    item.append(quote);
  }
  elements.messages.append(item);
}

function renderChat() {
  const entries = conversations.get(meeting?.id) ?? [];
  const busy = pending.has(meeting?.id);
  elements.welcome.hidden = entries.length > 0;
  elements.messages.replaceChildren();
  entries.forEach(appendMessage);
  elements.status.textContent = busy ? 'Looking up transcript passages…' : '';
  elements.send.disabled = !meeting || busy;
  elements.question.disabled = !meeting;
  for (const prompt of document.querySelectorAll('[data-question]')) prompt.disabled = !meeting;
  elements['chat-scroll'].scrollTop = entries.length ? elements['chat-scroll'].scrollHeight : 0;
}

async function selectMeeting(id, loaded) {
  const ticket = ++selection;
  try {
    const next = loaded ?? await api('/' + encodeURIComponent(id));
    if (ticket !== selection) return;
    meeting = next;
    elements['download-transcript'].disabled = false;
    elements.breadcrumb.textContent = meeting.title;
    const speakers = new Set(meeting.turns.map(turn => turn.speaker)).size;
    const count = meeting.turns.length;
    elements['transcript-meta'].textContent = count + (count === 1 ? ' turn' : ' turns') + ' · ' + speakers + (speakers === 1 ? ' speaker' : ' speakers');
    elements.turns.replaceChildren(...meeting.turns.map(turn => {
      const row = node('article', '', 'turn');
      row.id = 'turn-' + turn.id;
      row.tabIndex = -1;
      row.append(node('span', turn.timestamp, 'time'), node('strong', turn.speaker), node('p', turn.body));
      return row;
    }));
    elements['transcript-panel'].scrollTop = 0;
    for (const choice of elements.library.children) choice.setAttribute('aria-current', String(choice.dataset.id === id));
    elements.question.value = '';
    renderChat();
  } catch (error) {
    if (ticket === selection) elements.status.textContent = error.message;
  }
}

async function loadLibrary() {
  const list = await api('');
  elements.library.replaceChildren(...list.map(({ id, title }) => {
    const button = node('button', '', 'meeting');
    button.dataset.id = id;
    const icon = node('span', '▤');
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon, document.createTextNode(title));
    button.addEventListener('click', () => selectMeeting(id));
    return button;
  }));
  return list;
}

async function ask(question) {
  if (!meeting || !question || pending.has(meeting.id)) return;
  const { id } = meeting;
  if (!conversations.has(id)) conversations.set(id, []);
  const entries = conversations.get(id);
  entries.push({ question });
  pending.add(id);
  elements.question.value = '';
  renderChat();
  try { entries.push(await api('/' + encodeURIComponent(id) + '/ask', { question })); }
  catch (error) { entries.push({ heading: 'Couldn’t answer', message: error.message }); }
  finally {
    pending.delete(id);
    if (meeting?.id === id) renderChat();
  }
}

elements.composer.addEventListener('submit', event => {
  event.preventDefault();
  ask(elements.question.value.trim());
});
document.querySelectorAll('[data-question]').forEach(button => {
  button.disabled = true;
  button.addEventListener('click', () => ask(button.dataset.question));
});
elements['toggle-transcript'].addEventListener('click', () => showTranscript(elements['transcript-panel'].hidden));
elements['download-transcript'].addEventListener('click', () => {
  const link = node('a');
  link.href = '/api/meetings/' + encodeURIComponent(meeting.id) + '/transcript.txt';
  link.click();
});
showTranscript(!matchMedia('(max-width: 740px)').matches);
elements['open-upload'].addEventListener('click', () => {
  elements['upload-error'].textContent = '';
  elements['upload-dialog'].showModal();
});
elements['close-upload'].addEventListener('click', () => elements['upload-dialog'].close());
elements['upload-dialog'].addEventListener('cancel', event => {
  if (audioBusy || elements['submit-upload'].disabled) event.preventDefault();
});
elements['transcript-file'].addEventListener('change', async () => {
  const file = elements['transcript-file'].files[0];
  if (!file) return;
  try {
    if (file.size > 200_000) throw new Error('Choose a text file under 200 KB.');
    elements['transcript-text'].value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (!elements.title.value.trim()) elements.title.value = file.name.replace(/\.txt$/iu, '').slice(0, 100);
    elements['upload-error'].textContent = '';
  } catch (error) { elements['upload-error'].textContent = error.message; }
  finally { elements['transcript-file'].value = ''; }
});
elements['audio-file'].addEventListener('change', () => {
  elements.transcribe.disabled = !elements['audio-file'].files.length;
});
elements.transcribe.addEventListener('click', async () => {
  const file = elements['audio-file'].files[0];
  if (!file || audioBusy) return;
  elements['audio-status'].textContent = '';
  if (file.size > audioLimit) {
    elements['audio-status'].textContent = 'Choose a WAV recording under 32 MB.';
    return;
  }
  audioBusy = true;
  for (const id of ['audio-file', 'transcribe', 'submit-upload', 'close-upload', 'transcript-file', 'transcript-text']) elements[id].disabled = true;
  elements['audio-status'].textContent = 'Transcribing locally. This can take a few minutes…';
  try {
    const response = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: file });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Transcription failed.');
    elements['transcript-text'].value = payload.transcript;
    if (!elements.title.value.trim()) elements.title.value = file.name.replace(/\.wav$/iu, '').slice(0, 100);
    elements['upload-error'].textContent = '';
    elements['audio-status'].textContent = 'Transcript ready. Review it, then add the meeting.';
  } catch (error) { elements['audio-status'].textContent = error.message; }
  finally {
    audioBusy = false;
    for (const id of ['audio-file', 'transcribe', 'submit-upload', 'close-upload', 'transcript-file', 'transcript-text']) elements[id].disabled = false;
  }
});

async function loadAudioConfig() {
  try {
    const response = await fetch('/api/features');
    if (!response.ok) throw new Error('Audio configuration unavailable.');
    const features = await response.json();
    if (!features.audioEnabled) {
      elements['audio-help'].textContent = 'Local Whisper is required. See Audio transcription in the README for setup.';
      return;
    }
    audioLimit = features.maxAudioBytes;
    elements['audio-file'].disabled = false;
  } catch (error) { elements['audio-help'].textContent = error.message; }
}

loadAudioConfig();
elements['upload-form'].addEventListener('submit', async event => {
  event.preventDefault();
  if (audioBusy || elements['submit-upload'].disabled) return;
  elements['submit-upload'].disabled = true;
  elements['close-upload'].disabled = true;
  elements['upload-error'].textContent = '';
  try {
    const title = elements.title.value.trim();
    const transcript = elements['transcript-text'].value.trim();
    if (!title || !transcript) throw new Error('Enter a meeting title and transcript.');
    const next = await api('', { title, transcript });
    elements['upload-dialog'].close();
    elements['upload-form'].reset();
    elements.transcribe.disabled = true;
    elements['audio-status'].textContent = '';
    await selectMeeting(next.id, next);
    try {
      await loadLibrary();
      for (const button of elements.library.children) button.setAttribute('aria-current', String(button.dataset.id === meeting.id));
    } catch (error) { elements.status.textContent = 'Meeting saved. Library refresh failed: ' + error.message; }
  } catch (error) { elements['upload-error'].textContent = error.message; }
  finally {
    elements['submit-upload'].disabled = false;
    elements['close-upload'].disabled = false;
  }
});

try {
  const list = await loadLibrary();
  await selectMeeting((list.find(item => item.id === 'demo') ?? list[0]).id);
} catch (error) { elements.status.textContent = error.message; }
