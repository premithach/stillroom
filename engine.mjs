const linePattern = /^(?:\[(\d{1,3}:\d{2}(?::\d{2})?)\]|(\d{1,3}:\d{2}(?::\d{2})?))\s+([^:\\]{1,80}):\s*(\S.*)$/u;
const stopWords = new Set('what which who how why when where was were did has have are the and for about can you could would should this that tell please meeting transcript team discuss discussed with from our their they them all any does into will'.split(' '));

function words(value) {
  return [...new Set((value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => word.length > 1 && !stopWords.has(word))
    .map(word => word.replace(/(?:ing|ed|s)$/u, '')))];
}

export function parseTranscript(input) {
  const turns = [];
  for (const line of input.replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const match = line.trim().match(linePattern);
    if (!match) throw new Error('Use one turn per line in the format [01:23] Speaker: What they said.');
    const [, bracketed, plain, speaker, body] = match;
    const timestamp = bracketed || plain;
    if (timestamp.split(':').slice(1).some(part => Number(part) >= 60)) throw new Error('Timestamp minutes and seconds after a colon must be below 60.');
    turns.push({ id: turns.length + 1, timestamp, speaker: speaker.trim(), body });
  }
  if (!turns.length) throw new Error('Add at least one timestamped speaker turn.');
  return turns;
}

export function answerQuestion(question, turns) {
  const terms = words(question);
  const patterns = {
    actions: /\b(?:i[’']ll|i will|action items?|assigned to|will own|will send)\b/iu,
    decisions: /\b(?:decided|decision was|agreed|approved|settled)\b/iu,
    risks: /\b(?:risk|blocker|concern|at risk|blocked)\b/iu,
  };
  const broad = /^(?:(?:give me|show me|list|summarize|what are|what were|what is|what was|what|were there any|any|the|all|main|key|open|next)\s+)*(action items?|follow[ -]?ups?|next steps?|decisions?(?: (?:were |was )?made)?|agreements?|risks?|blockers?|concerns?|summary|overview|meeting)(?:\s+(?:from|of|in)\s+(?:this|the)\s+meeting)?[?.!]*$/iu.exec(question.trim());
  const kind = broad?.[1].toLowerCase() ?? '';
  const intent = /action|follow|step/u.test(kind) ? 'actions'
    : /decision|agreement/u.test(kind) ? 'decisions'
    : /risk|blocker|concern/u.test(kind) ? 'risks' : '';
  const overview = /summary|overview|meeting/u.test(kind);
  const documentWords = turns.map(turn => words(turn.speaker + ' ' + turn.body));
  const frequency = new Map(terms.map(term => [term, documentWords.filter(tokens => tokens.includes(term)).length]));
  const ranked = turns.map((turn, index) => {
    const score = intent ? Number(patterns[intent].test(turn.body))
      : overview ? Number(index === 0 || Object.values(patterns).some(pattern => pattern.test(turn.body)))
      : terms.reduce((sum, term) => documentWords[index].includes(term)
        ? sum + Math.log(1 + turns.length / frequency.get(term)) : sum, 0);
    return { turn, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.turn.id - b.turn.id);
  if (!ranked.length) {
    return { heading: 'No matching evidence', message: 'I couldn’t find a relevant passage in this transcript. Try a speaker name or a term that appears in the meeting.', sources: [] };
  }
  return {
    heading: ({ actions: 'Action items', decisions: 'Decisions', risks: 'Risks and blockers' })[intent] || (overview ? 'Meeting highlights' : 'Relevant transcript excerpts'),
    message: '',
    sources: ranked.slice(0, overview ? 6 : 5).map(item => item.turn),
  };
}
