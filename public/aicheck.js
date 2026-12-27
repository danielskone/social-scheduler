// AI video caption check (New post). For accounts where every video is made with AI, such as
// an AI presenter selling clothes. TikTok and TikTok Shop allow AI videos when they are labeled,
// but not when the words claim something that never happened. This finds those words and
// says how to fix them. It only warns; it never blocks a post.
(function (root) {
  const RULES = [
    {
      key: 'experience',
      re: /\b(i|we) (wore|bought|tried|tested|own|ordered|have been wearing|ve been wearing|love wearing|wear this)\b|\bmy (honest|real) review\b|\bon my body\b|\bi('m| am) wearing\b/i,
      why: 'An AI presenter did not really wear or buy this, so these words could count as a fake review.',
      fix: 'Describe the item instead, for example: Soft ribbed knit, true to size, comes in 4 colors.',
    },
    {
      key: 'results',
      re: /\b(lose|losing) (weight|pounds|inches)\b|\bslimming\b|\bburns? fat\b|\blooks? \d+ ?(lbs|pounds) (thinner|lighter)\b|\bbefore and after\b|\bguarantee[ds]?\b|\b100% (results|guaranteed)\b|\bcures?\b/i,
      why: 'Promises of results (weight loss, before and after, guaranteed) are not allowed with AI video, because the AI can show a result the clothes do not give.',
      fix: 'Say what the item is and how it is made, not what it will do to your body.',
    },
    {
      key: 'real',
      re: /\bnot (an? )?ai\b|\breal (person|girl|woman|model)\b|\b100% real\b|\bno filter\b|\bunedited\b/i,
      why: 'This says the video is real, but it is made with AI. TikTok can remove the video or the account for that.',
      fix: 'Remove those words. TikTok will show the AI-generated label.',
    },
    {
      key: 'person',
      re: /\b([Aa]s seen on|[Ww]orn by|[Ss]ame as|[Jj]ust like) [A-Z][a-z]+ [A-Z][a-z]+/,
      why: 'Naming a famous person can look like they endorse your product. AI videos must not suggest that.',
      fix: 'Remove the person\'s name.',
    },
  ];

  function checkAiCaption(text) {
    const t = String(text || '');
    return RULES.filter((r) => r.re.test(t)).map(({ key, why, fix }) => ({ key, why, fix }));
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { checkAiCaption };
  else root.checkAiCaption = checkAiCaption;
})(this);
