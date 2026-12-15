// ==================================================================
// FlClash 云端订阅覆写脚本（融合 A/B 优点，修复 B 的回退项）
// 1. 保留云端订阅流量/到期显示，支持纯 proxies、纯 proxy-providers 与混合订阅
// 2. 规则基于 MetaCubeX/meta-rules-dat .mrs 每日自动更新
// 3. 如需公司内网分域 DNS，在 office 填写 { suffix: "corp.example", dns: "10.1.2.3" }
// ==================================================================

const office = [];
// Meta 登录、账户中心、AI 和关联资源共用 AI 策略，具体出口由该组选择。
const metaDomains = [
  "meta.com", "meta.ai",
  "facebook.com", "facebook.net", "fb.com", "fb.me",
  "fbcdn.net", "fbcdn.com", "fbsbx.com", "fbsbx.net",
  "instagram.com", "cdninstagram.com", "threads.net", "threads.com",
];

const customRules = [
  // "DOMAIN-SUFFIX,example.com,🚀节点选择",
  // "DOMAIN-SUFFIX,某国内站.com,DIRECT",
  // 拦截 T3 Code 遥测上报
  "DOMAIN-SUFFIX,ingest.t3.codes,REJECT",
  // 如不使用 Axiom 且需一并拦截 T3 Connect 中继诊断，可取消下一行注释
  // "DOMAIN-SUFFIX,axiom.co,REJECT",
];
// 仅拦截 Google/YouTube 的 QUIC (UDP/443)，既避免弱 UDP 节点看油管转圈，又不误伤国内 App；不需要可改为 false
const blockGoogleQuic = true;

const probe = "https://www.gstatic.com/generate_204";
const group = {
  main: "🚀节点选择",
  auto: "♻️自动选择",
  rest: "🐟漏网之鱼",
  ads: "🛑广告拦截",
  ai: "🤖AI服务",
  google: "🔍谷歌服务",
  ms: "Ⓜ️微软服务",
  apple: "🍎苹果服务",
  github: "🐱GitHub",
  tg: "📲电报消息",
  other: "🌍其他地区",
  info: "📊套餐信息",
};

const regions = [
  ["🇭🇰香港节点", /🇭🇰|香港|港岛|港島|港区|港區|港服|港线|港線|Hong[ -]?Kong|(?:^|[^a-z])(?:HK|HKG)(?:[^a-z]|$)|^港(?:\d|[- ])/i],
  ["🇹🇼台湾节点", /🇹🇼|[台臺][湾灣北中南]|Taiwan|Taipei|(?:^|[^a-z])(?:TW|TPE)(?:[^a-z]|$)/i],
  ["🇯🇵日本节点", /🇯🇵|日本|東京|东京|大阪|Japan|Tokyo|Osaka|(?:^|[^a-z])(?:JP|NRT|HND|KIX)(?:[^a-z]|$)/i],
  ["🇰🇷韩国节点", /🇰🇷|[韩韓][国國]|首[尔爾]|Korea|Seoul|(?:^|[^a-z])(?:KR|ICN)(?:[^a-z]|$)/i],
  ["🇺🇸美国节点", /🇺🇸|美[国國]|[圣聖]何塞|洛杉[矶磯]|[硅矽]谷|西雅[图圖]|United[ -]?States|Los Angeles|Seattle|(?:^|[^a-z])(?:US|USA|LAX|SJC|SEA)(?:[^a-z]|$)/i],
  ["🇸🇬狮城节点", /🇸🇬|新加坡|[狮獅]城|Singapore|(?:^|[^a-z])(?:SG|SIN)(?:[^a-z]|$)/i],
];

const otherAiRegion = /🇬🇧|🇩🇪|🇫🇷|🇳🇱|🇨🇦|🇦🇺|英国|英國|德国|德國|法国|法國|荷兰|荷蘭|加拿大|澳大利亚|澳大利亞|(?:^|[^a-z])(?:UK|GB|DE|FR|NL|CA|AU|Germany|France|Canada|Australia)(?:[^a-z]|$)/i;
const infoRegex = /剩[余餘](?:流量|额度|額度|[:：\s]*\d)|(?:流量|套餐|订阅|訂閱).{0,4}(?:剩[余餘]|到期|重置)|(?:到期|过期|過期|重置)(?:时间|時間|日期|[:：\s]*\d)|(?:官[网網]|[订訂][阅閱]地址|[导導]航|[发發]布|防失[联聯]|失[联聯]|群[组組]|[频頻]道|客服|通知|公告|售[后後]|[网網]址|[备備]用)(?:[页頁]|地址|入口|[链鏈]接)?[:：\s]|防失[联聯]|[导導]航[页頁]|[发發]布[页頁]|最新[网網]址|官方群|[电電][报報]群|TG群|[联聯][系繫]客服|(?:expire[ds]?|expiry|traffic (?:left|remaining)|remaining traffic)(?:[^a-z]|$)/i;

function main(config) {
  if (!config || typeof config !== "object") return config;
  const raw = Array.isArray(config.proxies) ? config.proxies : [];
  const providers = (config["proxy-providers"] && typeof config["proxy-providers"] === "object")
    ? config["proxy-providers"]
    : {};
  const use = Object.keys(providers);
  if (raw.length === 0 && use.length === 0) return config;

  const reserved = new Set(
    ["DIRECT", "REJECT", "REJECT-DROP", "PASS", "COMPATIBLE", "GLOBAL"]
      .concat(Object.values(group), regions.map((r) => r[0]))
  );
  const seen = new Set();
  const validNames = [];
  for (const p of raw) {
    if (!p || typeof p.name !== "string") continue;
    const trimmed = p.name.trim();
    if (!trimmed || seen.has(trimmed) || reserved.has(trimmed)) continue;
    seen.add(trimmed);
    validNames.push(p.name);
  }

  const notices = validNames.filter((n) => infoRegex.test(n));
  const realAll = validNames.filter((n) => !infoRegex.test(n));
  const real = realAll.length > 0 ? realAll : (use.length > 0 ? [] : validNames);

  const buckets = regions.map(() => []);
  const other = [];
  for (const n of real) {
    const hit = regions.map((r, i) => (r[1].test(n) ? i : -1)).filter((i) => i >= 0);
    if (hit.length === 1 && !otherAiRegion.test(n)) buckets[hit[0]].push(n);
    else other.push(n); // 多地中转名不推测出口，统一归入其他地区
  }

  const select = (name, proxies) =>
    proxies && proxies.length ? { name, type: "select", proxies } : { name, type: "select" };
  const speed = (name, proxies) => ({
    name,
    type: "url-test",
    url: probe,
    interval: 300,
    tolerance: 50,
    lazy: true,
    ...(proxies && proxies.length ? { proxies } : {}),
  });

  const regional = regions.flatMap(([name], i) => (buckets[i].length ? [speed(name, buckets[i])] : []));
  if (other.length) regional.push(speed(group.other, other));
  const regionNames = regional.map((g) => g.name);

  // AI 候选：优先美/日/新/台/韩测速组 -> 单节点 -> 欧美澳加单节点；极端场景优雅降级，不锁死成 REJECT
  const hkRegex = regions[0][1];
  const aiRegions = [4, 2, 5, 1, 3].filter((i) => buckets[i].length).map((i) => regions[i][0]);
  const aiMainNodes = [4, 2, 5, 1, 3].flatMap((i) => buckets[i]);
  const aiKnownOther = other.filter((n) => otherAiRegion.test(n) && !regions.some((r) => r[1].test(n)));
  const nonHkOther = other.filter((n) => !hkRegex.test(n));
  const aiProxies = [];
  if (aiRegions.length) {
    aiProxies.push(...aiRegions, ...aiMainNodes, ...aiKnownOther, group.main);
  } else if (aiKnownOther.length) {
    if (other.every((n) => !hkRegex.test(n))) aiProxies.push(group.other);
    aiProxies.push(...aiKnownOther, group.main);
  } else if (nonHkOther.length) {
    if (other.every((n) => !hkRegex.test(n))) aiProxies.push(group.other);
    aiProxies.push(...nonHkOther, group.main);
  } else if (use.length === 0) {
    // 极端情况：整家机场只有香港节点且无 provider，保留主选与节点供手动处理
    aiProxies.push(group.main, ...real);
  }

  const uniq = (arr) => [...new Set(arr)];
  const dynamic = (g, aiOnly) => {
    if (!use.length) return g;
    g.use = use;
    g["exclude-filter"] = "(?i)" + infoRegex.source + (aiOnly ? "|" + hkRegex.source : "");
    g["empty-fallback"] = "COMPATIBLE";
    return g;
  };

  const normal = uniq([group.main, group.auto, ...regionNames, "DIRECT", ...real]);
  const direct = uniq(["DIRECT", group.main, ...regionNames, ...real]);
  const autoProxies = real.length > 0 ? real : (use.length > 0 ? [] : ["DIRECT"]);

  const groups = [
    dynamic(select(group.main, uniq([group.auto, ...regionNames, "DIRECT", ...real]))),
    dynamic(speed(group.auto, autoProxies)),
    dynamic(select(group.rest, normal)),
    select(group.ads, ["REJECT", "DIRECT"]),
    dynamic(select(group.ai, uniq(aiProxies)), true),
    dynamic(select(group.google, normal)),
    dynamic(select(group.ms, direct)),
    dynamic(select(group.apple, direct)),
    dynamic(select(group.github, normal)),
    dynamic(select(group.tg, normal)),
    ...regional,
  ];
  if (notices.length) groups.push(select(group.info, notices));
  config["proxy-groups"] = groups;

  // 校验原订阅链式代理/provider 出口引用，并保留原有 health-check 自定义设置
  const validTargets = new Set([
    ...validNames,
    ...groups.map((g) => g.name),
    "DIRECT", "REJECT", "GLOBAL", "COMPATIBLE", "PASS", "REJECT-DROP",
  ]);
  const checkTarget = (v, owner) => {
    if (v && !validTargets.has(v)) throw Error(owner + " 引用了覆写后不存在的出口：" + v);
  };
  for (const p of raw) checkTarget(p && p["dialer-proxy"], (p && p.name) || "proxy");
  for (const k of use) {
    const p = providers[k] || {};
    checkTarget(p.proxy, k);
    checkTarget((p.override || {})["dialer-proxy"], k);
    p["health-check"] = {
      enable: true,
      url: probe,
      interval: 300,
      lazy: true,
      ...(p["health-check"] || {}),
    };
  }

  config["unified-delay"] = true;
  config["tcp-concurrent"] = true;
  config.ipv6 = false;
  config.profile = { ...(config.profile || {}), "store-selected": true, "store-fake-ip": true };

  config.sniffer = {
    ...(config.sniffer || {}),
    enable: true,
    "force-dns-mapping": true,
    "parse-pure-ip": true,
    "override-destination": true,
    sniff: {
      HTTP: { ports: [80, "8080-8880"], "override-destination": true },
      TLS: { ports: [443, 8443] },
      QUIC: { ports: [443, 8443] },
    },
  };

  const cnDNS = ["https://dns.alidns.com/dns-query#DIRECT", "https://doh.pub/dns-query#DIRECT"];
  const abroadDNS = [
    "https://dns.google/dns-query#" + group.auto,
    "https://cloudflare-dns.com/dns-query#" + group.auto,
  ];
  const policy = { "testingcf.jsdelivr.net": cnDNS };
  for (const o of office) policy["+." + o.suffix] = [o.dns + "#DIRECT"];
  policy["rule-set:private_site"] = ["system"];
  policy["rule-set:games_cn,microsoft_cn,apple_cn"] = cnDNS;
  policy["rule-set:cn_site"] = cnDNS;

  const oldDns = config.dns || {};
  config.dns = {
    ...(oldDns.listen ? { listen: oldDns.listen } : {}),
    enable: true,
    ipv6: false,
    "enhanced-mode": "fake-ip",
    "fake-ip-range": "198.18.0.1/16",
    "fake-ip-filter-mode": "blacklist",
    "fake-ip-filter": [
      "+.lan",
      "+.local",
      "+.msftconnecttest.com",
      "+.msftncsi.com",
      "localhost.ptlogin2.qq.com",
      "*.*.*.srv.nintendo.net",
      "*.*.stun.playstation.net",
      "xbox.*.*.microsoft.com",
      "*.*.xboxlive.com",
      "+.stun.*.*",
      "+.stun.*.*.*",
      "time.*.com",
      "ntp.*.com",
      "rule-set:private_site,cn_site",
      ...office.map((o) => "+." + o.suffix),
    ],
    "respect-rules": true,
    "prefer-h3": false,
    "default-nameserver": ["223.5.5.5", "119.29.29.29"],
    "direct-nameserver": cnDNS,
    "direct-nameserver-follow-policy": true,
    "proxy-server-nameserver": cnDNS,
    "nameserver-policy": policy,
    nameserver: abroadDNS,
  };

  const base = "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/";
  const rp = {};
  const addRp = (kind, entries) => {
    for (const [id, file] of Object.entries(entries)) {
      const suffix = kind + "/" + file + ".mrs";
      rp[id] = {
        type: "http",
        behavior: kind === "geosite" ? "domain" : "ipcidr",
        format: "mrs",
        interval: 86400,
        proxy: "DIRECT",
        path: "./rules/metacubex/" + suffix,
        url: base + suffix,
      };
    }
  };
  addRp("geosite", {
    private_site: "private",
    ads: "category-ads-all",
    ai: "category-ai-!cn",
    google: "google",
    github: "github",
    gitlab: "gitlab",
    atlassian: "atlassian",
    games_cn: "category-games@cn",
    microsoft_cn: "microsoft@cn",
    microsoft: "microsoft",
    apple_cn: "apple-cn",
    apple: "apple",
    telegram_site: "telegram",
    proxy_site: "geolocation-!cn",
    cn_site: "cn",
  });
  addRp("geoip", {
    private_ip: "private",
    google_ip: "google",
    telegram_ip: "telegram",
    cn_ip: "cn",
  });
  config["rule-providers"] = rp;

  config.rules = [
    ...customRules,
    ...office.map((o) => "DOMAIN-SUFFIX," + o.suffix + ",DIRECT"),
    "RULE-SET,private_site,DIRECT",
    "RULE-SET,private_ip,DIRECT,no-resolve",
    "RULE-SET,ads," + group.ads,
    ...(blockGoogleQuic ? ["AND,((RULE-SET,google),(NETWORK,UDP),(DST-PORT,443)),REJECT"] : []),
    // 保留前面的自定义、内网与广告规则，优先于通用代理和国内 IP 分流。
    ...metaDomains.map((domain) => "DOMAIN-SUFFIX," + domain + "," + group.ai),
    "RULE-SET,ai," + group.ai,
    "RULE-SET,google," + group.google,
    "RULE-SET,google_ip," + group.google + ",no-resolve",
    "RULE-SET,github," + group.github,
    "RULE-SET,gitlab," + group.github,
    "RULE-SET,atlassian," + group.github,
    "RULE-SET,games_cn,DIRECT",
    "RULE-SET,microsoft_cn,DIRECT",
    "RULE-SET,microsoft," + group.ms,
    "RULE-SET,apple_cn,DIRECT",
    "RULE-SET,apple," + group.apple,
    "RULE-SET,telegram_site," + group.tg,
    "RULE-SET,telegram_ip," + group.tg + ",no-resolve",
    "RULE-SET,proxy_site," + group.main,
    "RULE-SET,cn_site,DIRECT",
    "RULE-SET,cn_ip,DIRECT",
    "MATCH," + group.rest,
  ];

  return config;
}
