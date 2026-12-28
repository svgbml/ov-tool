// Feedback for pages without the kit: puts a link that opens a prefilled GitHub issue in a box on the page.
// The person sees the issue there and sends it. Nothing from their files, answers or screen may go in here:
// only the name and version of the tool, the browser and the language.
// Use: feedback(box, { id: 'repository', version: '1.0.0', lang: 'nl' }) each time the texts are drawn.
function feedback(box, { id, version, lang = 'nl', heading = 'h3' }) {
  const TEXT = {
    nl: { title: 'Feedback', open: 'Feedback geven op GitHub', text: 'Opent een bericht op GitHub met alleen de naam en versie van dit programma, je browser en de taal al ingevuld. Je leest het na en verstuurt het zelf. Daarvoor heb je een GitHub-account nodig, en iedereen kan het bericht lezen.',
      what: '**Wat gaat er mis, of wat mis je?**', before: '**Wat deed je vlak daarvoor?**', public: '_Iedereen kan dit lezen. Zet er geen gegevens van jezelf of anderen en geen eigen bestanden in._', lang: 'Nederlands', file: 'geopend als bestand', web: 'geopend op een website' },
    en: { title: 'Feedback', open: 'Give feedback on GitHub', text: 'Opens a message on GitHub with only the name and version of this program, your browser and the language filled in. You read it and send it yourself. You need a GitHub account for that, and everyone can read the message.',
      what: '**What goes wrong, or what is missing?**', before: '**What did you do just before that?**', public: '_Everyone can read this. Do not include data about yourself or others, or your own files._', lang: 'English', file: 'opened as a file', web: 'opened on a website' },
  };
  const t = TEXT[lang] ?? TEXT.en, ua = navigator.userAgent;
  const [name, v] = [['Edge', /Edg\w*\/(\d+)/], ['Opera', /OPR\/(\d+)/], ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/], ['Chrome', /(?:Chrome|CriOS)\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/]]
    .map(([n, re]) => [n, ua.match(re)?.[1]]).find((x) => x[1]) ?? ['?', ''];
  const on = [['Android', /Android/], ['iPhone/iPad', /iPhone|iPad/], ['Windows', /Windows/], ['macOS', /Macintosh/], ['Linux', /Linux|CrOS/]].find(([, re]) => re.test(ua))?.[0];
  const facts = [`${id} ${version}`.trim(), [`${name} ${v}`.trim(), on].filter(Boolean).join(', '), t.lang, location.protocol === 'file:' ? t.file : t.web];
  const body = `${t.what}\n\n\n\n${t.before}\n\n\n\n${t.public}\n\n---\n${facts.join('\n')}\n`;
  const add = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const link = add('a', { href: `https://github.com/svgbml/${id}/issues/new?body=${encodeURIComponent(body)}`, target: '_blank', rel: 'noreferrer' }, t.open);
  box.replaceChildren(add(heading, {}, t.title), add('p', {}, t.text), add('p', {}, link));
}
