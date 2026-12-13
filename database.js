/**
 * BIS AI Intelligent Assistant - Unified BIS Database & Knowledge Repository
 * SIH Problem Statement 26107
 * 
 * Ingests, indexes, and searches across all official BIS datasets:
 * - Indian Standards (standards.json)
 * - Testing Laboratories (laboratories.json)
 * - Official Portals & Services (services.json)
 * - Official FAQs (faqs.json)
 * - Mandatory Quality Control Orders (qco_orders.json)
 * - Interactive Knowledge Base (knowledge_base.json)
 */

const fs = require('fs');
const path = require('path');

const PRODUCT_IS_HINTS = [
  { pattern: /\b(kettle|water heater|liquid heating|tea maker)\b/i, codes: ['is302215', 'is3021'] },
  { pattern: /\b(drinking water|bottled water|packaged water|ro water|mineral water)\b/i, codes: ['is14543'] },
  { pattern: /\b(lithium|battery|power bank|cell)\b/i, codes: ['is16046'] },
  { pattern: /\b(helmet|two-wheeler|motorcycle helmet|protective helmet)\b/i, codes: ['is4151'] },
  { pattern: /\b(led|luminaire|lamp|bulb|lighting)\b/i, codes: ['is10322', 'is16102'] },
  { pattern: /\b(mobile|phone|smartphone|laptop|adapter|charger|it goods|electronics)\b/i, codes: ['is13252', 'is16046', 'is16333', 'is616'] },
  { pattern: /\b(toy|toys|plush)\b/i, codes: ['is9873'] },
  { pattern: /\b(solar|pv|photovoltaic)\b/i, codes: ['is14286'] },
  { pattern: /\b(pressure cooker|cooker)\b/i, codes: ['is2347', 'is12258'] },
  { pattern: /\b(gold|jewellery|hallmark|huid)\b/i, codes: ['is1417', 'is1418'] }
];

function extractIsAliases(input = '') {
  const text = String(input || '').toLowerCase();
  const aliases = new Set();

  // Match IS codes with optional parts and year suffixes, e.g. "IS 14543:2024", "IS 16046 (Part 1 & 2): 2018", "IS 302-2-15"
  const matches = text.match(/\bis\s*\/?\s*(?:iec\s*)?\d+(?:-\d+)*(?:\s*\([^)]*\))?(?:\s*(?:part|pt)\s*\d+)?(?:\s*:\s*\d{4})?/gi) || [];
  for (const m of matches) {
    // Strip trailing :YYYY and parenthetical (Part ...)
    const base = m
      .replace(/:\s*\d{4}/g, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/\b(?:part|pt)\s*\d+\b/gi, '')
      .replace(/\biec\b/gi, '')
      .trim();
    const compact = base.replace(/[^a-z0-9]/g, '');
    if (compact.length >= 4) {
      aliases.add(compact);
    }
    // Also add primary numeric segment e.g. is302 from is302215? Only keep full hyphenated base + first number if multi-part like is10322-5-1 -> is10322
    const headMatch = base.match(/^is\s*\/?\s*(\d+)/i);
    if (headMatch && headMatch[1].length >= 4) {
      aliases.add(`is${headMatch[1]}`);
    }
  }

  return Array.from(aliases);
}

class BISDatabase {
  constructor(dataDir = path.join(__dirname, 'data')) {
    this.dataDir = dataDir;
    this.standards = [];
    this.laboratories = [];
    this.services = [];
    this.faqs = [];
    this.qcoOrders = [];
    this.onlineInfo = null;
    this.conversationsFile = path.join(this.dataDir, 'conversations.json');
    this.conversations = new Map();
    
    this.loadAll();
  }

  loadAll() {
    try {
      this.standards = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'standards.json'), 'utf8'));
    } catch (e) { this.standards = []; }

    try {
      this.laboratories = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'laboratories.json'), 'utf8'));
    } catch (e) { this.laboratories = []; }

    try {
      this.services = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'services.json'), 'utf8'));
    } catch (e) { this.services = []; }

    try {
      this.faqs = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'faqs.json'), 'utf8'));
    } catch (e) { this.faqs = []; }

    try {
      this.qcoOrders = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'qco_orders.json'), 'utf8'));
    } catch (e) { this.qcoOrders = []; }

    try {
      this.onlineInfo = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'bis_online_information.json'), 'utf8'));
    } catch (e) { this.onlineInfo = null; }

    try {
      this.knowledgeBase = JSON.parse(fs.readFileSync(path.join(this.dataDir, 'knowledge_base.json'), 'utf8'));
    } catch (e) { this.knowledgeBase = {}; }

    try {
      if (fs.existsSync(this.conversationsFile)) {
        const list = JSON.parse(fs.readFileSync(this.conversationsFile, 'utf8'));
        list.forEach(c => this.conversations.set(c.id, c));
      }
    } catch (e) { this.conversations = new Map(); }
  }

  saveConversationsToDisk() {
    try {
      const list = Array.from(this.conversations.values());
      fs.writeFileSync(this.conversationsFile, JSON.stringify(list, null, 2), 'utf8');
    } catch (e) {
      console.error('Error saving conversations to disk:', e);
    }
  }

  saveConversation(id, sessionData) {
    const existing = this.conversations.get(id) || {};
    const updated = {
      ...existing,
      ...sessionData,
      id,
      updated_at: new Date().toISOString()
    };
    this.conversations.set(id, updated);
    this.saveConversationsToDisk();
    return updated;
  }

  getConversation(id) {
    return this.conversations.get(id) || null;
  }

  getAllConversations() {
    return Array.from(this.conversations.values()).sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
  }

  deleteConversation(id) {
    const deleted = this.conversations.delete(id);
    if (deleted) this.saveConversationsToDisk();
    return deleted;
  }

  /**
   * Find an Indian Standard by normalized IS number or ID
   */
  findStandardByNumber(isNumber = '') {
    const raw = decodeURIComponent(String(isNumber || '')).toLowerCase().trim();
    if (!raw) return null;

    const direct = this.standards.find(
      s => s.is_number.toLowerCase().includes(raw) || s.id.toLowerCase() === raw
    );
    if (direct) return direct;

    const targetAliases = extractIsAliases(raw);
    if (targetAliases.length === 0) return null;

    return this.standards.find(s => {
      const stdAliases = extractIsAliases(s.is_number);
      return targetAliases.some(a => stdAliases.includes(a));
    }) || null;
  }

  /**
   * Search Indian Standards
   */
  searchStandards(query = '', category = '', status = '') {
    const q = query.toLowerCase().trim();
    const qAliases = this.resolveQueryToIsAliases(q);
    return this.standards.filter(std => {
      const stdAliases = extractIsAliases(std.is_number);
      const aliasMatch = qAliases.length > 0 && qAliases.some(a => stdAliases.includes(a));

      const matchQ = !q || aliasMatch ||
        std.is_number.toLowerCase().includes(q) ||
        std.title.toLowerCase().includes(q) ||
        std.scope.toLowerCase().includes(q) ||
        (std.product_names && std.product_names.some(p => p.toLowerCase().includes(q) || q.includes(p.toLowerCase())));
      
      const matchCat = !category || std.category.toLowerCase().includes(category.toLowerCase());
      const matchStat = !status || std.status.toLowerCase().includes(status.toLowerCase());
      return matchQ && matchCat && matchStat;
    });
  }

  /**
   * Resolve query text to matching IS code aliases (via direct IS parsing, standards catalog, and product hints)
   */
  resolveQueryToIsAliases(text = '') {
    const aliases = new Set(extractIsAliases(text));
    const low = String(text || '').toLowerCase().trim();
    if (!low) return [];

    // Check product names in standards catalog
    for (const std of this.standards) {
      const prodMatch = std.product_names && std.product_names.some(
        p => low.includes(p.toLowerCase()) || p.toLowerCase().includes(low)
      );
      if (prodMatch) {
        extractIsAliases(std.is_number).forEach(a => aliases.add(a));
      }
    }

    // Check extended product hints (e.g. LED Luminaire, Mobile Phone)
    for (const hint of PRODUCT_IS_HINTS) {
      if (hint.pattern.test(low)) {
        hint.codes.forEach(c => aliases.add(c));
      }
    }

    return Array.from(aliases);
  }

  /**
   * Search Laboratories by city, state, product, scheme, or standard
   */
  searchLaboratories(query = '', state = '', standard = '') {
    const q = query.toLowerCase().trim();
    const st = state.toLowerCase().trim();
    const std = standard.toLowerCase().trim();

    const qAliases = this.resolveQueryToIsAliases(q);
    const stdAliases = this.resolveQueryToIsAliases(std);

    const isMsmeOrSchemeQuery = /\b(msme|50%|udyam|concession|scheme\s*i\b|scheme\s*1\b|isi\b|isi mark)/i.test(q);
    const isCrsSchemeQuery = /\b(scheme\s*ii\b|scheme\s*2\b|crs\b|r-number|meity)/i.test(q);

    return this.laboratories.filter(lab => {
      const labAliases = lab.scopes.flatMap(s => extractIsAliases(s));

      const qAliasMatch = qAliases.length > 0 && qAliases.some(a => labAliases.includes(a));
      const schemeMatch =
        (isMsmeOrSchemeQuery && /(bis|national|regional|branch|central)/i.test(`${lab.name} ${lab.category}`)) ||
        (isCrsSchemeQuery && lab.scopes.some(s => /16046|13252|14286|616|10322|16102|crs/i.test(s)));

      const matchQ = !q || qAliasMatch || schemeMatch ||
        lab.name.toLowerCase().includes(q) ||
        lab.lab_code.toLowerCase().includes(q) ||
        (lab.category && lab.category.toLowerCase().includes(q)) ||
        lab.district.toLowerCase().includes(q) ||
        lab.state.toLowerCase().includes(q) ||
        lab.scopes.some(s => s.toLowerCase().includes(q));

      const matchState = !st || lab.state.toLowerCase().includes(st) || lab.district.toLowerCase().includes(st);

      const stdAliasMatch = stdAliases.length > 0 && stdAliases.some(a => labAliases.includes(a));
      const matchStd = !std || stdAliasMatch || lab.scopes.some(s => s.toLowerCase().includes(std));

      return matchQ && matchState && matchStd;
    });
  }

  /**
   * Get list of unique laboratory states
   */
  getLaboratoryStates() {
    return Array.from(new Set(this.laboratories.map(l => l.state))).filter(Boolean).sort();
  }

  /**
   * Search Official FAQs
   */
  searchFAQs(query = '') {
    const q = query.toLowerCase().trim();
    if (!q) return this.faqs;
    return this.faqs.filter(f => 
      f.question.toLowerCase().includes(q) ||
      f.answer.toLowerCase().includes(q) ||
      f.category.toLowerCase().includes(q)
    );
  }

  /**
   * Search Quality Control Orders
   */
  searchQCO(query = '') {
    const q = query.toLowerCase().trim();
    if (!q) return this.qcoOrders;
    return this.qcoOrders.filter(o =>
      o.order_name.toLowerCase().includes(q) ||
      o.ministry.toLowerCase().includes(q) ||
      o.covered_products.some(p => p.toLowerCase().includes(q))
    );
  }

  /**
   * Search Services & Portals
   */
  searchServices(query = '') {
    const q = query.toLowerCase().trim();
    if (!q) return this.services;
    return this.services.filter(s =>
      s.name.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q) ||
      (s.features && s.features.some(f => f.toLowerCase().includes(q)))
    );
  }

  /**
   * Get Live Database Stats
   */
  getStats() {
    return {
      standards_count: this.standards.length,
      laboratories_count: this.laboratories.length,
      services_count: this.services.length,
      faqs_count: this.faqs.length,
      qco_orders_count: this.qcoOrders.length,
      online_info_loaded: Boolean(this.onlineInfo)
    };
  }
}

module.exports = BISDatabase;
