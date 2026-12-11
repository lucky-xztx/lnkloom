export interface WritingQuote { text: string; author: string }

// Short excerpts from classical texts, kept offline with their sources.
export const writingQuotes: readonly WritingQuote[] = [
  { text: '读书破万卷，下笔如有神。', author: '杜甫《奉赠韦左丞丈二十二韵》' },
  { text: '纸上得来终觉浅，绝知此事要躬行。', author: '陆游《冬夜读书示子聿》' },
  { text: '问渠那得清如许？为有源头活水来。', author: '朱熹《观书有感》' },
  { text: '温故而知新，可以为师矣。', author: '《论语·为政》' },
  { text: '知之者不如好之者，好之者不如乐之者。', author: '《论语·雍也》' },
  { text: '工欲善其事，必先利其器。', author: '《论语·卫灵公》' },
  { text: '敏而好学，不耻下问。', author: '《论语·公冶长》' },
  { text: '博学而笃志，切问而近思。', author: '《论语·子张》' },
  { text: '博观而约取，厚积而薄发。', author: '苏轼《稼说送张琥》' },
  { text: '旧书不厌百回读，熟读深思子自知。', author: '苏轼《送安惇秀才失解西归》' },
  { text: '不积跬步，无以至千里。', author: '《荀子·劝学》' },
  { text: '锲而不舍，金石可镂。', author: '《荀子·劝学》' },
  { text: '学然后知不足，教然后知困。', author: '《礼记·学记》' },
  { text: '修辞立其诚。', author: '《周易·乾·文言》' },
  { text: '千里之行，始于足下。', author: '《道德经》第六十四章' },
  { text: '持之以恒，审思而慎取之。', author: 'Inkloom 写作札记' },
  { text: '文章合为时而著，歌诗合为事而作。', author: '白居易《与元九书》' },
  { text: '文章本天成，妙手偶得之。', author: '陆游《文章》' },
  { text: '吟安一个字，捻断数茎须。', author: '卢延让《苦吟》' },
  { text: '奇文共欣赏，疑义相与析。', author: '陶渊明《移居》' },
  { text: '好读书，不求甚解；每有会意，便欣然忘食。', author: '陶渊明《五柳先生传》' },
  { text: '行到水穷处，坐看云起时。', author: '王维《终南别业》' },
  { text: '操千曲而后晓声，观千剑而后识器。', author: '刘勰《文心雕龙·知音》' },
  { text: '登山则情满于山，观海则意溢于海。', author: '刘勰《文心雕龙·神思》' },
  { text: '把最想说的那一句，先写下来。', author: 'Inkloom 写作札记' },
  { text: '今天写不完的，明天仍可以从这一行接上。', author: 'Inkloom 写作札记' },
];

export function getDailyQuoteIndex(date = new Date()): number {
  const key = date.getFullYear() * 1000 + date.getMonth() * 32 + date.getDate();
  return ((key % writingQuotes.length) + writingQuotes.length) % writingQuotes.length;
}

export function formatQuoteMarkdown({ text, author }: WritingQuote): string {
  return `> 「${text}」\n> —— ${author}`;
}
