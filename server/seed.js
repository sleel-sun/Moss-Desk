// Demo content for Moss Desk. Everything is intentionally hand-written so the
// product feels like a real specialty-coffee support team from the first click.

const now = Date.now();
const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
const daysAgo = (days) => new Date(now - days * 86400000).toISOString();

export const WORKSPACE = {
  name: '野径咖啡',
  slug: 'wildway-coffee',
  plan: 'Growth',
  timezone: 'Asia/Shanghai',
  language: '简体中文',
  replyTime: '通常 1 分钟内回复',
  description: '把山野装进杯子里。',
};

export const WIDGET_DEFAULTS = {
  color: '#1F4D3E',
  accent: '#E86745',
  greeting: '嗨，需要帮你挑一支豆子吗？',
  introTitle: '嗨，我是小野',
  introText: '野径咖啡的在线助手，通常 1 分钟内回复。想找一支适合你的豆子，还是想咨询订单？',
  autoReply: '收到，我是野径咖啡的小助手，已经把你的消息转给客服伙伴。通常 1 分钟内回复，着急的话可以直接补充订单号～',
  quickReplies: ['推荐一支手冲豆', '我的订单到哪了？', '订阅怎么暂停？'],
  offlineText: '现在是非工作时间，留言后我们会在次日上午 9:00 前回复你。',
  showBranding: true,
};

export const TEAM = [
  { id: 'tm_lin', name: '林可', role: '客服主管', email: 'lin@wildway.coffee', color: '#1F4D3E', online: 1 },
  { id: 'tm_jiang', name: '江野', role: '售前顾问', email: 'jiangye@wildway.coffee', color: '#C46D45', online: 1 },
  { id: 'tm_li', name: '阿梨', role: '售后专员', email: 'ali@wildway.coffee', color: '#3E6F8A', online: 1 },
  { id: 'tm_zhou', name: '周舟', role: '内容运营', email: 'zhouzhou@wildway.coffee', color: '#8B7B3E', online: 0 },
];

export const CONTACTS = [
  {
    id: 'ct_zhou', name: '周予安', email: 'zhouyuan@hey.co', phone: '138 0013 2208', location: '上海', company: '自由职业',
    avatar_color: '#D98E63', tags: ['手冲爱好者', '复购客'], channels: ['网站聊天', '邮件'], created_at: daysAgo(46), last_seen_at: ago(2),
    note: '第二次回购，偏爱浅烘和柑橘调。刚入手手冲套装，可以多给一点冲煮建议。', lifetime_value: 1280, orders: 6,
  },
  {
    id: 'ct_shen', name: '沈听', email: 'shen@northwind.design', phone: '139 1102 7781', location: '杭州', company: '北风设计',
    avatar_color: '#7A8B5A', tags: ['企业客户', '高价值'], channels: ['网站聊天', '邮件'], created_at: daysAgo(82), last_seen_at: ago(14),
    note: '负责团队中秋礼盒采购，决策人是创始人。今天需要向老板汇报方案，响应要快。', lifetime_value: 12800, orders: 3,
  },
  {
    id: 'ct_chen', name: '陈知夏', email: 'zhixia.chen@outlook.com', phone: '136 8821 4410', location: '成都', company: '',
    avatar_color: '#C77E7E', tags: ['新客', '物流关注'], channels: ['网站聊天'], created_at: daysAgo(9), last_seen_at: ago(25),
    note: '首单客户，周末要送人，对时效比较敏感。', lifetime_value: 268, orders: 1,
  },
  {
    id: 'ct_ajie', name: '阿哲', email: 'alex@zhe.co', phone: '137 7706 9932', location: '深圳', company: '独立摄影师',
    avatar_color: '#4F7C8C', tags: ['器具玩家', '复购客'], channels: ['网站聊天', 'Instagram'], created_at: daysAgo(120), last_seen_at: ago(40),
    note: '器具控，买过三套手冲器具。售后处理及时，可以顺带推荐新到的分享壶。', lifetime_value: 1940, orders: 8,
  },
  {
    id: 'ct_jianghe', name: '姜禾', email: 'jianghe@studio.cn', phone: '135 2209 1187', location: '北京', company: '禾木设计咨询',
    avatar_color: '#C59A4B', tags: ['订阅者', '企业报销'], channels: ['邮件', '网站聊天'], created_at: daysAgo(64), last_seen_at: ago(66),
    note: '订阅者，付款习惯用公司报销，开票信息需要特别核对。', lifetime_value: 760, orders: 4,
  },
  {
    id: 'ct_sumu', name: '苏木', email: 'sumu@wildmail.com', phone: '186 6621 0043', location: '大理', company: '',
    avatar_color: '#8A7E6A', tags: ['订阅者', '常客'], channels: ['WhatsApp', '网站聊天'], created_at: daysAgo(190), last_seen_at: ago(128),
    note: '订阅已陪伴 14 个月，喜欢果香型豆子，对咖啡风味很有研究。', lifetime_value: 2300, orders: 11,
  },
  {
    id: 'ct_gunian', name: '顾念', email: 'gunian@me.com', phone: '133 9087 6512', location: '南京', company: '',
    avatar_color: '#A3746B', tags: ['会员', '复购客'], channels: ['网站聊天'], created_at: daysAgo(210), last_seen_at: ago(185),
    note: '老会员，积分使用频率高，沟通时可以直接给明确时间。', lifetime_value: 560, orders: 3,
  },
  {
    id: 'ct_yu', name: '余音', email: 'yuyin@art.cn', phone: '188 3401 7726', location: '重庆', company: '',
    avatar_color: '#718C9E', tags: ['新客'], channels: ['网站聊天'], created_at: daysAgo(5), last_seen_at: ago(325),
    note: '首单刚发就改地址，已改到公司地址。', lifetime_value: 198, orders: 1,
  },
  {
    id: 'ct_xiaoman', name: '小满', email: 'xiaoman@post.com', phone: '134 8872 9901', location: '厦门', company: '',
    avatar_color: '#D0A34A', tags: ['复购客', '挂耳爱好者'], channels: ['网站聊天'], created_at: daysAgo(75), last_seen_at: ago(245),
    note: '冲泡时间有限，爱买挂耳，桂花挂耳复购过三次。', lifetime_value: 890, orders: 5,
  },
  {
    id: 'ct_liangyue', name: '梁月', email: 'liangyue@qq.com', phone: '159 0082 3317', location: '广州', company: '',
    avatar_color: '#6E8F7A', tags: ['新客', '已退款'], channels: ['网站聊天'], created_at: daysAgo(12), last_seen_at: ago(1200),
    note: '退货原因是不喜欢日晒发酵感，已退款，后续推荐水洗豆。', lifetime_value: 0, orders: 1,
  },
  {
    id: 'ct_xiazhi', name: '夏至', email: 'xiazhi@proton.me', phone: '131 7740 2286', location: '苏州', company: '',
    avatar_color: '#CA7B54', tags: ['手冲爱好者'], channels: ['Instagram', '网站聊天'], created_at: daysAgo(30), last_seen_at: ago(280),
    note: '从 Instagram 认识，喜欢花果香，正在尝试冷萃。', lifetime_value: 1120, orders: 5,
  },
  {
    id: 'ct_he', name: '何川', email: 'hechuan@corp.cn', phone: '139 7781 4405', location: '武汉', company: '河川科技',
    avatar_color: '#5D6B82', tags: ['企业客户', '高价值'], channels: ['邮件'], created_at: daysAgo(140), last_seen_at: ago(2800),
    note: '公司月度办公豆采购，每月约 40 公斤，季度结算。', lifetime_value: 9800, orders: 2,
  },
  {
    id: 'ct_web_demo-visitor-linxi', name: '林溪', email: 'linxi@wildway.club', phone: '', location: '上海', company: '',
    avatar_color: '#D07B55', tags: ['网站访客', '新客'], channels: ['网站聊天'], created_at: daysAgo(2), last_seen_at: ago(1),
    note: '官网注册会员，买过一次水洗豆。', lifetime_value: 168, orders: 1,
  },
];

export const CONVERSATIONS = [
  {
    id: 'cv_zhou', contact_id: 'ct_zhou', subject: '手冲研磨度怎么选？', channel: '网站聊天', status: 'open', priority: 'high',
    assignee: 'tm_lin', starred: 1, tags: ['产品咨询', '手冲'], source_page: '/products/yirgacheffe',
    ai_summary: '新客首次购买耶加雪菲，想确认手冲研磨度与烘焙程度。已给出 C40 22–24 格、91–92℃ 的冲煮建议；客户追问酸感如何调整，并拍下豆子照片希望确认是否为浅烘。',
    ai_intent: '产品咨询 · 手冲入门',
    sentiment: 'positive',
    ai_suggestions: [
      '从照片看是浅烘没错，豆表干爽、颜色偏肉桂色，正是耶加雪菲的风格。',
      '明天冲的时候可以先用 23 格、92℃ 试一杯，酸感明亮但不尖锐就对了。',
      '如果还是偏酸，把它调细一格；如果发苦发涩，我们再往粗调，慢慢来。',
    ],
    messages: [
      { author_type: 'visitor', body: '你好，刚收到耶加雪菲。我是手冲新手，研磨度应该调到多少呀？', at: ago(56), read: 1 },
      { author_type: 'agent', author_id: 'tm_lin', author_name: '林可', body: '欢迎入坑手冲！耶加雪菲这支豆子建议从中等偏细开始，类似细砂糖的颗粒感，水温 91–92℃。', at: ago(52), read: 1 },
      { author_type: 'agent', author_id: 'tm_lin', author_name: '林可', body: '如果有 C40，可以先从 22–24 格试起；粉水比 1:16，15g 豆子配 240ml 水，慢慢绕圈注水就好。', at: ago(51), read: 1 },
      { author_type: 'visitor', body: '明白，那如果喝起来有点酸，是磨粗了还是磨细了？', at: ago(28), read: 1 },
      { author_type: 'agent', author_id: 'tm_lin', author_name: '林可', body: '偏酸通常是萃取不足，可以把研磨调细 1–2 格，或者把水温提高 1℃ 再试试。', at: ago(25), read: 1 },
      { author_type: 'visitor', body: '好，我明天试试。还有，我拍了一张豆子的照片，这个颜色是不是浅烘？', at: ago(2), read: 0, meta: { image: '/assets/coffee-beans.svg', imageAlt: '刚收到的耶加雪菲咖啡豆' } },
    ],
  },
  {
    id: 'cv_shen', contact_id: 'ct_shen', subject: '企业团购与定制礼盒', channel: '网站聊天', status: 'open', priority: 'urgent',
    assignee: 'tm_jiang', starred: 1, tags: ['企业客户', '高价值', '团购'], source_page: '/corporate',
    ai_summary: '企业客户咨询 200 份中秋定制礼盒，预算约 3 万元，希望 9 月 20 日前送达杭州。江野已给出 300 元档双产区豆 + 定制挂耳方案，客户今天需要向老板汇报，待确认设计定稿时间。',
    ai_intent: '企业团购 · 定制礼盒',
    sentiment: 'positive',
    ai_suggestions: [
      '可以的，我先把 200 份礼盒的完整方案和报价单整理给你，今天下班前发到你邮箱。',
      '9 月 20 日前送达杭州没问题，建议 9 月 10 日前定稿设计，给生产留够时间。',
      '如果想把预算控制在 3 万内，我们可以搭配两款单一产区豆和定制挂耳，腰封和贺卡都包含。',
    ],
    messages: [
      { author_type: 'visitor', body: '你好，我们在给团队准备中秋礼盒，想订 200 份，可以定制腰封和贺卡吗？', at: ago(118), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '可以的，200 份我们可以做专属腰封和烫金贺卡。方便说下预算区间和希望送达的日期吗？', at: ago(110), read: 1 },
      { author_type: 'visitor', body: '预算大概 300 元一份，希望 9 月 20 日前到杭州。', at: ago(94), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '没问题，300 元档可以选两支单一产区豆 + 定制挂耳礼盒。9 月 20 日前送达需要我们在 9 月 10 日前定稿设计。', at: ago(90), read: 1 },
      { author_type: 'visitor', body: '预算总共 3 万左右，9 月 20 日前能到吗？我这边今天需要给老板一个方案。', at: ago(14), read: 0 },
    ],
  },
  {
    id: 'cv_chen', contact_id: 'ct_chen', subject: '订单 #W1024 还没发货', channel: '网站聊天', status: 'open', priority: 'high',
    assignee: 'tm_li', starred: 0, tags: ['物流', '新客'], source_page: '/account/orders',
    ai_summary: '客户订单 #W1024 在杭州中转场滞留，已提交催件。客户周末要送人，今早再次确认时效，已看到物流更新但担心明天才到。',
    ai_intent: '订单物流 · 催件与时效',
    sentiment: 'attention',
    ai_suggestions: [
      '我看到了，包裹已经重新发出，按目前的路线明天下午前能到成都，周末送礼来得及。',
      '实在抱歉让你担心了，我再帮你备注加急，有任何异常我第一时间联系你。',
      '如果明天中午前没有派送，我这边直接为你安排顺丰同城补送，费用我们承担。',
    ],
    messages: [
      { author_type: 'visitor', body: '你好，我的订单 #W1024 显示已揽收三天了，物流一直没更新。', at: ago(128), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '抱歉让你久等了，我马上帮你联系顺丰核实，稍等几分钟。', at: ago(123), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '查到包裹在杭州中转场滞留了，我已经提交催件，今天下午会重新发出。', at: ago(55), read: 1 },
      { author_type: 'visitor', body: '好的，麻烦尽快，周末要送人的。', at: ago(40), read: 1 },
      { author_type: 'visitor', body: '有结果了吗？', at: ago(32), read: 0 },
      { author_type: 'visitor', body: '看到物流动了，但显示要明天才到，来得及吗？', at: ago(25), read: 0 },
    ],
  },
  {
    id: 'cv_ajie', contact_id: 'ct_ajie', subject: '冷萃壶漏水，想申请换货', channel: '网站聊天', status: 'pending', priority: 'normal',
    assignee: 'tm_li', starred: 0, tags: ['售后', '换货'], source_page: '/products/cold-brew-pot',
    ai_summary: '客户反馈冷萃壶滤网接口渗漏，已提供视频确认。阿梨直接安排换新、旧件免寄回，新包裹 24 小时内发出，客户等待单号。',
    ai_intent: '售后换货 · 质量反馈',
    sentiment: 'neutral',
    ai_suggestions: [
      '换新单已经建好了，新包裹会在今天 18:00 前发出，单号出来后我马上发你。',
      '旧壶不用寄回，直接留用或者丢掉都可以，这次真的抱歉。',
      '收到新壶后先用清水试一下密封圈，有任何问题随时找我，我都在。',
    ],
    messages: [
      { author_type: 'visitor', body: '你好，上周买的冷萃壶第一次用就漏水，壶口拧紧还是渗水。', at: ago(170), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '抱歉给你添麻烦了，方便拍个小视频确认一下漏水位置吗？', at: ago(160), read: 1 },
      { author_type: 'visitor', body: '发你了，就是滤网接口那里一直滴。', at: ago(60), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '收到视频啦，确实接口处有渗漏。我这边直接给你安排换新，旧件不用寄回，新包裹 24 小时内发出。', at: ago(42), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '已经为你登记好啦，物流单号出来后我会同步给你。', at: ago(40), read: 1 },
      { author_type: 'note', author_id: 'tm_lin', author_name: '林可', body: '这位是器具老客，下次上新的分享壶可以优先发体验邀请。', at: ago(35), read: 1 },
    ],
  },
  {
    id: 'cv_jianghe', contact_id: 'ct_jianghe', subject: '电子发票抬头需要修改', channel: '邮件', status: 'open', priority: 'normal',
    assignee: null, starred: 0, tags: ['发票'], source_page: '',
    ai_summary: '客户需要将已开具的电子发票抬头由个人改为公司，已提供公司名称与税号。当前未分配，需售后同事核实后红冲重开。',
    ai_intent: '发票 · 抬头修改',
    sentiment: 'neutral',
    ai_suggestions: [
      '可以的，收到你提供的抬头和税号，我这边马上帮你红冲重开。',
      '电子发票重开后会自动发送到你的邮箱，一般 10 分钟内就能收到。',
      '如果原发票已经报销入账，也可以先作废再重新申请，我来协助你处理。',
    ],
    messages: [
      { author_type: 'visitor', body: '你好，我昨天的订单要开电子发票，抬头不小心选成个人了，能改成公司吗？', at: ago(78), read: 0 },
      { author_type: 'visitor', body: '公司名称是「北京禾木设计咨询有限公司」，税号 91110105MA01X8K27L。', at: ago(70), read: 0 },
    ],
  },
  {
    id: 'cv_sumu', contact_id: 'ct_sumu', subject: '订阅想暂停一周', channel: 'WhatsApp', status: 'open', priority: 'normal',
    assignee: null, starred: 0, tags: ['订阅'], source_page: '',
    ai_summary: '订阅老客下周出差，希望暂停一周的订阅配送，并计划下个月换成果香明显的花魁。当前未分配，可由订阅专员直接处理。',
    ai_intent: '订阅管理 · 暂停与换豆',
    sentiment: 'positive',
    ai_suggestions: [
      '可以的，我帮你把下周这一期暂停，本周的豆子会照常发出。',
      '下个月换花魁没问题，我直接帮你在订阅里改成花魁，需要的话也可以选研磨度。',
      '暂停期间不会扣费，想恢复的时候在这里说一声就行。',
    ],
    messages: [
      { author_type: 'visitor', body: '你好，下周要出差，订阅的咖啡能暂停一周吗？', at: ago(134), read: 0 },
      { author_type: 'visitor', body: '另外下个月想换成像花魁那样的果香豆。', at: ago(128), read: 0 },
    ],
  },
  {
    id: 'cv_gunian', contact_id: 'ct_gunian', subject: '会员积分没有到账', channel: '网站聊天', status: 'pending', priority: 'low',
    assignee: 'tm_lin', starred: 0, tags: ['会员'], source_page: '/account/points',
    ai_summary: '客户上周订单积分未到账，查询后是订单昨天刚签收，系统将在今晚发放 196 积分。客户接受，等待到账后确认。',
    ai_intent: '会员积分 · 到账查询',
    sentiment: 'positive',
    ai_suggestions: [
      '积分会在今晚 24:00 前到账，一共 196 分，到时候可以留意一下。',
      '如果明天还没看到，直接回来找我，我帮你手动补上。',
    ],
    messages: [
      { author_type: 'visitor', body: '我上周买了两袋豆子，积分还没到账，是自动到吗？', at: ago(210), read: 1 },
      { author_type: 'agent', author_id: 'tm_lin', author_name: '林可', body: '积分会在订单确认收货后 24 小时内自动到账。我帮你查了一下，这笔订单昨天刚签收，系统今天晚间会发放 196 积分。', at: ago(200), read: 1 },
      { author_type: 'visitor', body: '好的，那我晚点再看看。', at: ago(195), read: 1 },
      { author_type: 'agent', author_id: 'tm_lin', author_name: '林可', body: '没问题，如果明天还没到，随时找我，我帮你手动补上。', at: ago(185), read: 1 },
    ],
  },
  {
    id: 'cv_xiaoman', contact_id: 'ct_xiaoman', subject: '桂花挂耳什么时候补货？', channel: '网站聊天', status: 'open', priority: 'normal',
    assignee: null, starred: 0, tags: ['缺货', '产品咨询'], source_page: '/products/osmanthus-drip',
    ai_summary: '老客想囤桂花挂耳，页面显示售罄，询问补货时间。当前未分配，可登记到货提醒并推荐同系列替代。',
    ai_intent: '库存补货 · 到货提醒',
    sentiment: 'neutral',
    ai_suggestions: [
      '桂花挂耳预计本周五补货，我可以先帮你登记到货提醒，到了第一时间通知你。',
      '想囤两盒的话，到货后我帮你留货，不用一直刷新页面。',
      '如果着急喝，也可以先试试同系列的桂花冷萃，风味会更清甜一点。',
    ],
    messages: [
      { author_type: 'visitor', body: '桂花挂耳还有吗？页面上标了售罄，大概什么时候补货呀？', at: ago(247), read: 0 },
      { author_type: 'visitor', body: '想囤两盒，怕等太久。', at: ago(245), read: 0 },
    ],
  },
  {
    id: 'cv_xiazhi', contact_id: 'ct_xiazhi', subject: '耶加雪菲和花魁怎么选？', channel: 'Instagram', status: 'pending', priority: 'normal',
    assignee: 'tm_jiang', starred: 0, tags: ['产品咨询'], source_page: '',
    ai_summary: '客户在耶加雪菲和花魁之间纠结，已根据风味偏好推荐花魁，并给出冷萃参数 1:12、冷藏 12 小时。客户已下单。',
    ai_intent: '产品咨询 · 风味选择',
    sentiment: 'positive',
    ai_suggestions: [
      '如果喜欢草莓和热带水果的甜感，花魁做冷萃会很适合。',
      '冷萃建议粉水比 1:12，冷藏 12 小时，喝之前加一块大冰会更清爽。',
      '收到豆子后有任何冲煮问题，随时来问我。',
    ],
    messages: [
      { author_type: 'visitor', body: '想买一支果香明显的豆子，耶加雪菲和花魁更推荐哪个？', at: ago(310), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '喜欢柑橘、茉莉这种明亮酸质的话选耶加雪菲；想要草莓、热带水果和更饱满的甜感，花魁会更讨喜。', at: ago(300), read: 1 },
      { author_type: 'visitor', body: '那我还是选花魁吧，适合做冷萃吗？', at: ago(290), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '很适合，冷萃会把花魁的莓果甜感放得更大。粉水比 1:12，冷藏 12 小时就很好喝。', at: ago(285), read: 1 },
      { author_type: 'visitor', body: '好，已下单，谢谢！', at: ago(280), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '谢谢喜欢，收到豆子后有任何冲煮问题随时来问我。', at: ago(275), read: 1 },
    ],
  },
  {
    id: 'cv_yu', contact_id: 'ct_yu', subject: '收货地址填错了，能修改吗？', channel: '网站聊天', status: 'pending', priority: 'normal',
    assignee: 'tm_li', starred: 0, tags: ['订单', '地址修改'], source_page: '/account/orders',
    ai_summary: '新客下单后填写了错误收货地址，已改为重庆市渝北区金开大道 88 号 3 栋，新地址已确认并发送订单确认单。',
    ai_intent: '订单修改 · 收货地址',
    sentiment: 'positive',
    ai_suggestions: [
      '已经帮你改成新地址了，订单确认单会重新发到你的邮箱。',
      '包裹今天下午发出，发出后单号会同步到你的订单页。',
    ],
    messages: [
      { author_type: 'visitor', body: '你好，刚下的单收货地址写错了，能改成「重庆市渝北区金开大道 88 号 3 栋」吗？', at: ago(360), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '可以的，我帮你修改。麻烦确认一下完整的收件人和电话。', at: ago(350), read: 1 },
      { author_type: 'visitor', body: '收件人余音，电话 188 3401 7726。', at: ago(342), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '已经修改好啦，新的订单确认单发到你的邮箱了。', at: ago(335), read: 1 },
    ],
  },
  {
    id: 'cv_liangyue', contact_id: 'ct_liangyue', subject: '退货退款进度咨询', channel: '网站聊天', status: 'resolved', priority: 'normal',
    assignee: 'tm_li', starred: 0, tags: ['退货', '已解决'], source_page: '/account/orders',
    ai_summary: '客户申请退货，仓库已完成质检，退款 2,160 元原路退回，预计 1–3 个工作日到账。对话已解决。',
    ai_intent: '退货退款 · 进度跟进',
    sentiment: 'neutral',
    ai_suggestions: [],
    messages: [
      { author_type: 'visitor', body: '你好，我申请的退货已经寄回了，退款什么时候到账？', at: ago(1460), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '我帮你查一下，退货仓库还在质检中，预计今天处理完成。', at: ago(1440), read: 1 },
      { author_type: 'visitor', body: '好的，谢谢。', at: ago(1330), read: 1 },
      { author_type: 'agent', author_id: 'tm_li', author_name: '阿梨', body: '退款已经处理完成，2,160 元将原路退回，预计 1–3 个工作日到账。', at: ago(1200), read: 1 },
    ],
  },
  {
    id: 'cv_he', contact_id: 'ct_he', subject: '河川科技办公豆采购', channel: '邮件', status: 'resolved', priority: 'high',
    assignee: 'tm_jiang', starred: 1, tags: ['企业客户', '已解决'], source_page: '',
    ai_summary: '企业客户确定季度采购 120 公斤办公豆，已完成合同审批，首月配送已安排。对话已解决。',
    ai_intent: '企业团购 · 长期采购',
    sentiment: 'positive',
    ai_suggestions: [],
    messages: [
      { author_type: 'visitor', body: '你好，我们公司想长期采购办公用豆，每月大概 40 公斤，有企业价吗？', at: ago(5800), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '有的，每月 40 公斤可以走企业月度方案，单价会比零售低 18%，并且支持每月定时配送。', at: ago(5790), read: 1 },
      { author_type: 'visitor', body: '可以，先按季度签，麻烦发个合同和报价单看看。', at: ago(4350), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '报价单和合同已经发到你的邮箱，确认后我这边安排首月配送。', at: ago(2880), read: 1 },
      { author_type: 'visitor', body: '收到，已经走完审批了，下周签约。', at: ago(2820), read: 1 },
      { author_type: 'agent', author_id: 'tm_jiang', author_name: '江野', body: '好的，合作愉快，首月配送会在签约后两天内安排。', at: ago(2800), read: 1 },
    ],
  },
];

export const ARTICLES = [
  {
    id: 'art_grind', title: '手冲研磨度与水温指南', category: '冲煮指南', status: 'published',
    excerpt: '从细砂糖到粗海盐，一张表看懂研磨度、水温与粉水比，找到你的第一杯好喝的手冲。',
    body: `研磨度是手冲里最值得先掌握的一个变量。它决定了水穿过咖啡粉的速度，也决定了萃取是否充分。

**先记住一个手感**
中等偏细：像细砂糖，适合大多数浅烘豆，也是耶加雪菲、花魁这类花果香豆子的安全起点。
中等：像粗砂糖，适合中烘豆或想突出甜感的配方。
偏粗：像粗海盐，适合深烘豆、冷萃或想要更干净口感的场景。

**水温怎么选**
浅烘豆：91–93℃。
中烘豆：88–91℃。
深烘豆：85–88℃。

**一个不会出错的起点**
15g 咖啡粉，240ml 水，粉水比 1:16；第一段注水 30g，闷蒸 30 秒；之后分两段慢慢注完，总时长 2 分钟左右。

**喝起来偏酸？**
说明萃取不足。先把研磨调细 1–2 格；如果还酸，再把水温提高 1℃。一次只改一个变量，才能喝出差别。

**喝起来发苦发涩？**
说明萃取过度。把研磨调粗 1–2 格，或者缩短最后一段注水的时间。`,
    views: 1240, helpful: 92, author: '林可', created_at: daysAgo(20), updated_at: daysAgo(2),
  },
  {
    id: 'art_storage', title: '咖啡豆保存的 5 个小常识', category: '冲煮指南', status: 'published',
    excerpt: '避光、密封、常温，别放冰箱。刚收到的豆子，先让它醒一醒再喝。',
    body: `咖啡豆的敌人只有四个：氧气、光线、湿气和高温。把这四件事处理好，风味就能多留两周。

**1. 原包装就很好**
我们用的是单向排气阀袋，每次取豆后把空气尽量挤出，再压紧封口条即可。

**2. 不要放冰箱**
冰箱的湿气和串味会让豆子迅速失去香气。除非你打算长期冷冻，否则常温阴凉处最好。

**3. 避光存放**
窗台和灶台旁边是最糟糕的位置。橱柜里、离热源远一点就够了。

**4. 少量多次买**
我们建议一次买 200g–500g，在烘焙后 7–30 天内喝完，这是风味最完整的窗口期。

**5. 刚收到先醒两天**
如果是新烘焙的豆子，收到后先放在阴凉处静置 2–3 天再开封，二氧化碳排掉一些，冲出来会更稳定。`,
    views: 876, helpful: 88, author: '周舟', created_at: daysAgo(35), updated_at: daysAgo(5),
  },
  {
    id: 'art_shipping', title: '订单发货与物流时效说明', category: '订单与物流', status: 'published',
    excerpt: '每天 14:00 前的订单当天发出，顺丰冷链与普通快递的时效，以及遇到延误时我们怎么处理。',
    body: `**发货时间**
工作日 14:00 前付款的订单当天发出；14:00 后的订单将在下一个工作日发出。周末订单顺延至周一，节假日以公告为准。

**配送时效**
江浙沪：次日达。
华东、华南、华北主要城市：1–2 天。
西南、西北：2–4 天。
偏远地区：3–5 天。

**运费说明**
单笔订单满 129 元包邮，未满收取 10 元运费。企业团购与订阅订单由专属客服确认配送安排。

**如果物流停滞**
超过 48 小时没有物流更新，请联系在线客服，我们会向承运商发起核实与催件。超过 72 小时仍未恢复，可以为你补发或全额退款。`,
    views: 2104, helpful: 81, author: '阿梨', created_at: daysAgo(48), updated_at: daysAgo(1),
  },
  {
    id: 'art_return', title: '30 天无忧退换货政策', category: '售后政策', status: 'published',
    excerpt: '食品类与器具类的退换规则不同，先看这一篇，能帮你少走很多弯路。',
    body: `**咖啡豆与挂耳**
未开封的商品，在签收后 30 天内可以申请退货。因个人口味不喜欢而退货，需自行承担退回运费；我们承担寄出运费。

**器具类**
手冲壶、滤杯、分享壶、冷萃壶等器具，签收后 30 天内非人为损坏可申请退换。质量问题我们承担往返运费，并优先安排换新。

**不支持退换的情况**
已开封的咖啡豆、挂耳（质量问题除外）。
因使用不当或人为损坏的器具。
已经使用过的定制类商品。

**退款时效**
退货仓库质检通过后，退款会在 1–3 个工作日内原路退回。退款到账时间以支付渠道为准。`,
    views: 1688, helpful: 86, author: '阿梨', created_at: daysAgo(52), updated_at: daysAgo(7),
  },
  {
    id: 'art_subscribe', title: '订阅计划：暂停、跳过与取消', category: '订阅与账户', status: 'published',
    excerpt: '出差、喝不完、想换口味都可以随时调整。订阅应该跟着你的节奏走，而不是反过来。',
    body: `**如何暂停**
在「我的订阅」里选择「暂停下一期」，或直接联系在线客服。每 6 个月可以暂停最多 2 期，暂停期间不会扣费。

**如何跳过某一期**
如果只是某一周不方便收货，可以在扣款前 48 小时选择「跳过本期」。扣款后则只能修改收货信息或地址。

**如何换豆**
每期可以从当季在售豆子里自由选择，也可以选择「让烘焙师帮我选」。浅烘爱好者推荐耶加雪菲，喜欢甜感可以试试花魁。

**如何取消**
在下一期扣款前 48 小时取消即可，已经发出的订单不支持取消。取消后订阅权益保留，随时可以重新开启。`,
    views: 954, helpful: 90, author: '林可', created_at: daysAgo(30), updated_at: daysAgo(3),
  },
  {
    id: 'art_clean', title: '冷萃壶清洁与保养', category: '产品保养', status: 'published',
    excerpt: '滤网接口要拆开洗，密封圈别用开水烫。做好这三步，你的冷萃壶能用很多年。',
    body: `**每次使用后**
倒掉咖啡渣，用温水冲洗壶身和滤网。咖啡油脂会附着在滤网上，可以用少量中性洗洁精清洗。

**滤网接口要拆开**
旋转取下底部密封圈，用棉签清理接口缝隙。这里是最容易残留咖啡渣和产生异味的地方。

**不要用开水烫**
密封圈和塑料滤网架不适合高温。建议用 60℃ 以下的温水冲洗，自然晾干后再组装。

**定期除味**
每月用食品级柠檬酸浸泡一次壶身，再用清水冲净，可以去掉陈旧的咖啡味。

**发现渗漏怎么办**
先检查密封圈是否装反或老化。如果确认是接口渗漏，直接在聊天里联系我们，我们会为你安排换新。`,
    views: 642, helpful: 79, author: '周舟', created_at: daysAgo(28), updated_at: daysAgo(6),
  },
  {
    id: 'art_invoice', title: '电子发票申请与修改', category: '订阅与账户', status: 'published',
    excerpt: '下单时就能填开票信息；开错抬头别着急，在「订单详情」里就能申请重开。',
    body: `**什么时候可以开票**
订单发货后即可申请电子发票。发票会在申请后 10 分钟内发送到你的邮箱，也可以在「我的订单」里下载。

**如何填写开票信息**
结算页选择「需要发票」，填写企业名称、税号和接收邮箱。个人抬头只需填写姓名。

**抬头开错了怎么办**
订单发货后 30 天内，可以在订单详情页点击「申请重开」。已经开具的发票会先被红冲，再重新开具。企业发票需要提供正确的公司名称和税号。

**发票金额**
发票金额以实付金额为准，不含运费优惠和优惠券抵扣部分。`,
    views: 731, helpful: 84, author: '林可', created_at: daysAgo(26), updated_at: daysAgo(4),
  },
  {
    id: 'art_spring', title: '2025 春季新豆风味图鉴', category: '品牌故事', status: 'draft',
    excerpt: '四支春季新豆，从海拔、处理法到杯中风味的完整笔记。正在编辑中，准备在本周五发布。',
    body: `今年春天我们去了云南保山和埃塞俄比亚古吉，带回四支风格完全不同的豆子。

**花魁 · 日晒**
草莓、热带水果、酒心巧克力。适合冷萃和爱乐压。

**耶加雪菲 · 水洗**
柑橘、茉莉、蜂蜜。手冲和虹吸都能表现得很漂亮。

**保山小粒 · 蜜处理**
红糖、烤坚果、李子。适合牛奶咖啡，也适合作为日常口粮。

**西达摩 · 厌氧日晒**
百香果、酸奶、薄荷。风味大胆，建议用较低水温慢慢冲。

（本文仍在编辑中，发布前请补充冲煮参数与购买链接。）`,
    views: 0, helpful: 0, author: '周舟', created_at: daysAgo(3), updated_at: daysAgo(1),
  },
];

export const AUTOMATIONS = [
  {
    id: 'au_welcome', name: '新访客欢迎语', icon: 'sparkles', active: 1, runs: 1284, conversion: 0.32,
    description: '访客首次发来消息时，发送欢迎语与三条常见问题，减少等待焦虑。',
    trigger: '访客首次发送消息',
    steps: [
      { type: 'trigger', label: '访客发来第一条消息' },
      { type: 'message', label: '发送欢迎语 + 三条常见问题' },
      { type: 'tag', label: '打上「新访客」标签' },
    ],
  },
  {
    id: 'au_offline', name: '离线留言收集', icon: 'moon', active: 1, runs: 318, conversion: 0.88,
    description: '非工作时间自动说明服务时段，收集邮箱并生成一条待跟进工单。',
    trigger: '非工作时间收到消息',
    steps: [
      { type: 'trigger', label: '在服务时段外收到消息' },
      { type: 'message', label: '发送离线说明与留言表单' },
      { type: 'action', label: '收集邮箱，创建离线工单' },
    ],
  },
  {
    id: 'au_vip', name: '高价值客户优先分派', icon: 'crown', active: 1, runs: 87, conversion: 0.96,
    description: '识别企业客户与高价值客户，直接分派给客服主管并标记为加急。',
    trigger: '客户标签包含「企业客户」或累计消费 ≥ ¥5,000',
    steps: [
      { type: 'trigger', label: '命中高价值客户规则' },
      { type: 'action', label: '分配给客服主管 林可' },
      { type: 'tag', label: '标记为「加急」' },
    ],
  },
  {
    id: 'au_sla', name: '首次响应超时提醒', icon: 'clock', active: 1, runs: 42, conversion: 0.7,
    description: '首次响应超过 3 分钟时提醒在线客服，超时 10 分钟自动升级给主管。',
    trigger: '首次响应超过 3 分钟',
    steps: [
      { type: 'trigger', label: '首次响应超时 3 分钟' },
      { type: 'action', label: '提醒当前在线客服' },
      { type: 'action', label: '超时 10 分钟升级至主管' },
    ],
  },
  {
    id: 'au_csat', name: '对话结束满意度调研', icon: 'heart', active: 0, runs: 610, conversion: 0.41,
    description: '对话被标记为已解决后发送 1–5 星评价，低分自动创建回访任务。',
    trigger: '对话被标记为已解决',
    steps: [
      { type: 'trigger', label: '对话状态变为已解决' },
      { type: 'delay', label: '等待 2 分钟' },
      { type: 'message', label: '发送 1–5 星满意度评价' },
      { type: 'action', label: '低分自动创建回访任务' },
    ],
  },
];

export const AUTOMATION_TEMPLATES = [
  {
    id: 'tpl_followup', name: '到货提醒回访', icon: 'bell', description: '客户咨询缺货商品后，在到货时自动发送提醒与购买链接。',
    trigger: '客户咨询的商品恢复库存',
    steps: [
      { type: 'trigger', label: '商品库存从 0 变为可售' },
      { type: 'message', label: '发送到货提醒与购买链接' },
      { type: 'tag', label: '标记为「到货已通知」' },
    ],
  },
  {
    id: 'tpl_review', name: '好评邀请', icon: 'star', description: '订单签收 3 天后邀请客户评价，优质评价自动打上「铁粉」标签。',
    trigger: '订单签收满 3 天',
    steps: [
      { type: 'trigger', label: '订单签收满 3 天' },
      { type: 'delay', label: '等待 1 天' },
      { type: 'message', label: '发送评价邀请' },
      { type: 'tag', label: '好评客户打上「铁粉」标签' },
    ],
  },
  {
    id: 'tpl_handoff', name: 'AI 转人工', icon: 'sparkles', description: '当客户连续两次表示不满意，自动转接人工并附上对话摘要。',
    trigger: '客户连续两次表达不满',
    steps: [
      { type: 'trigger', label: '识别到客户情绪为「需要关注」' },
      { type: 'action', label: '转接在线人工客服' },
      { type: 'action', label: '把 AI 摘要发送给客服' },
    ],
  },
];

export const CANNED = [
  { id: 'can_hi', title: '欢迎语', shortcut: 'hi', body: '你好呀，欢迎来到野径咖啡。我是你的专属客服，有什么可以帮你？', category: '通用' },
  { id: 'can_logi', title: '物流查询', shortcut: 'logi', body: '我这边帮你查了物流：包裹目前……，预计……送达。我再帮你持续跟进，有更新第一时间告诉你。', category: '订单' },
  { id: 'can_grind', title: '研磨建议', shortcut: 'grind', body: '耶加雪菲这类浅烘豆建议从中等偏细开始，C40 可以先试 22–24 格，水温 91–92℃，粉水比 1:16。喝起来如果偏酸，可以试着磨细一点。', category: '产品' },
  { id: 'can_swap', title: '售后换货', shortcut: 'swap', body: '非常抱歉给你带来不好的体验。我这边直接为你安排换新，不需要寄回旧件，新的包裹会在 24 小时内发出。', category: '售后' },
  { id: 'can_bye', title: '结束语', shortcut: 'bye', body: '没问题～如果之后还有任何问题，随时回到这里找我。祝你今天有一杯好咖啡。', category: '通用' },
];

export const SETTINGS = {
  workspace: WORKSPACE,
  widget: WIDGET_DEFAULTS,
  notifications: { desktop: true, emailDigest: false },
};

export function buildStats() {
  // Deterministic 60 days of realistic support metrics.
  let seed = 20260308;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
  const rows = [];
  for (let i = 59; i >= 0; i--) {
    const d = new Date(now - i * 86400000);
    const date = fmt.format(d);
    const weekday = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(d) === 'Sun');
    const weekend = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' }).format(d);
    const isWeekend = weekend === 'Sat' || weekend === 'Sun';
    const trend = (59 - i) * 0.42;
    const base = 34 + trend + (isWeekend ? -8 : 0);
    const conversations = Math.max(18, Math.round(base + (rand() - 0.5) * 12));
    const resolved = Math.round(conversations * (0.8 + rand() * 0.1));
    const csat = Number((4.45 + rand() * 0.45).toFixed(2));
    const first_response_sec = Math.round(58 + rand() * 34 - (59 - i) * 0.18);
    const resolution_sec = Math.round(620 + rand() * 380);
    const channels = {
      web: Math.round(conversations * (0.55 + rand() * 0.07)),
      email: Math.round(conversations * (0.14 + rand() * 0.04)),
      instagram: Math.round(conversations * (0.1 + rand() * 0.04)),
      whatsapp: Math.round(conversations * (0.08 + rand() * 0.03)),
    };
    channels.web = conversations - channels.email - channels.instagram - channels.whatsapp;
    const topics = {
      '物流进度': Math.round(conversations * (0.24 + rand() * 0.05)),
      '产品咨询': Math.round(conversations * (0.21 + rand() * 0.05)),
      '退换货': Math.round(conversations * (0.15 + rand() * 0.04)),
      '发票': Math.round(conversations * (0.1 + rand() * 0.03)),
      '订阅管理': Math.round(conversations * (0.09 + rand() * 0.03)),
    };
    topics['其他'] = Math.max(0, conversations - Object.values(topics).reduce((a, b) => a + b, 0));
    rows.push({ date, conversations, resolved, csat, first_response_sec, resolution_sec, channels, topics });
  }
  return rows;
}

export const TEAM_STATS = {
  7: [
    { id: 'tm_lin', handled: 24, firstResponse: 44, csat: 4.9, resolution: 94 },
    { id: 'tm_jiang', handled: 19, firstResponse: 58, csat: 4.8, resolution: 90 },
    { id: 'tm_li', handled: 18, firstResponse: 51, csat: 4.8, resolution: 91 },
    { id: 'tm_zhou', handled: 7, firstResponse: 82, csat: 4.6, resolution: 86 },
  ],
  30: [
    { id: 'tm_lin', handled: 86, firstResponse: 47, csat: 4.9, resolution: 93 },
    { id: 'tm_jiang', handled: 74, firstResponse: 62, csat: 4.8, resolution: 88 },
    { id: 'tm_li', handled: 68, firstResponse: 55, csat: 4.7, resolution: 90 },
    { id: 'tm_zhou', handled: 31, firstResponse: 90, csat: 4.6, resolution: 85 },
  ],
};
