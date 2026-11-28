// v2.1 电台四分类规则。只认「台名 + tags」的关键词，纯本地规则、可复现、不调大模型。
// 想微调归类口径，改本文件的 keywords 即可，然后手动点一次「重新梳理目录」。

export type CategoryId = 'music' | 'news' | 'story' | 'other';

export interface CategoryRule {
  id: CategoryId;
  label: string;
  desc: string;
  rbTags: string[]; // 无本地目录时，实时降级的查询标签
  keywords: string[];
}

const MUSIC_WORDS = [
  'music', 'musique', 'musica', 'musik', 'radio paradise', 'somafm',
  'pop', 'rock', 'jazz', 'classical', 'ambient', 'electronic', 'dance', 'hits',
  'oldies', '80s', '90s', '70s', '60s', 'indie', 'folk', 'blues', 'chill', 'lounge',
  'synth', 'piano', 'anime', 'jpop', 'kpop', 'mandopop', 'cantopop', 'soundtrack',
  'instrumental', 'vocal', 'country', 'metal', 'eclectic', 'trance', 'house',
  'techno', 'soul', 'funk', 'reggae', 'hiphop', 'hip hop', 'opera', 'symphony',
  'classical', 'acoustic', 'retro', 'disco', 'schlager', 'chanson', 'flamenco',
  '音乐', '金曲', '怀旧', '流行', '摇滚', '爵士', '古典', '民谣', '电音', '舞曲',
  '轻音乐', '动漫', '钢琴', '交响', '老歌', '经典', '音乐之声', '音乐台', '金曲台',
];

const NEWS_WORDS = [
  '新闻', '资讯', '财经', '经济广播', '交通广播', '交通台', '中国之声', '环球资讯',
  '央广', '经济之声', 'news', 'npr', 'public radio', 'information', 'business news',
  'financial news', 'talk radio', 'radio news', 'headline', 'actualite', 'nachrichten',
];

const STORY_WORDS = [
  '相声', '评书', '德云社', '曲艺', '戏曲', '大鼓', '快板', '评话', '有声书',
  '有声小说', '故事台', '故事广播', '小说连播', '小说', '评书台', '茶馆', '相声广播',
  'crosstalk', 'storytelling', 'audiobook', 'audio book', 'spoken word', 'story radio',
];

export const CATEGORY_RULES: CategoryRule[] = [
  {
    id: 'story',
    label: '评书·相声',
    desc: '相声 · 评书 · 戏曲 · 有声故事',
    rbTags: ['storytelling', 'crosstalk', 'audiobook'],
    keywords: STORY_WORDS,
  },
  {
    id: 'news',
    label: '新闻',
    desc: '新闻 · 资讯 · 财经 · 交通广播',
    rbTags: ['news', 'talk', 'public radio'],
    keywords: NEWS_WORDS,
  },
  {
    id: 'music',
    label: '音乐',
    desc: '流行 · 摇滚 · 爵士 · 古典 · 电音 · 怀旧',
    rbTags: ['pop', 'rock', 'jazz', 'classical', 'electronic', '80s'],
    keywords: MUSIC_WORDS,
  },
  {
    id: 'other',
    label: '其他',
    desc: '未归类 · 综合 · 其它类型',
    rbTags: [],
    keywords: [],
  },
];

// 顺序即优先级：曲艺/新闻是强特征，先判；音乐次之；都不命中就是「其他」。
export function classifyCategory(input: {
  name: string;
  tags: string[];
  country?: string;
  language?: string;
}): CategoryId {
  const text = `${input.name || ''} ${(input.tags || []).join(' ')}`.toLowerCase();
  for (const rule of CATEGORY_RULES) {
    if (rule.id === 'other') continue;
    if (rule.keywords.some((kw) => text.includes(kw))) return rule.id;
  }
  return 'other';
}
