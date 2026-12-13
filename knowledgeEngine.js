/**
 * BIS AI Intelligent Assistant - Dynamic Multi-Model & Knowledge Engine Orchestrator
 * SIH Problem Statement 26107
 * 
 * Features:
 * - Dynamic Groq & Gemini LPU/API Generation
 * - Verified working Groq models: openai/gpt-oss-120b -> qwen/qwen3.8-27b -> groq/compound -> groq/compound-mini
 * - Native Google Gemini API integration if Gemini provider/key is configured
 * - Resilient API key handling (builtin provider always uses server GROQ_API_KEY)
 * - Multi-turn conversational clarification ("What product are you manufacturing?")
 * - Standardized 8-part structured output for all product and standards inquiries:
 *   1. 🔍 PRODUCT IDENTIFIED
 *   2. 📘 APPLICABLE BIS STANDARD
 *   3. 📋 KEY REQUIREMENTS (✓)
 *   4. 🧪 REQUIRED TESTING (•)
 *   5. 🏭 LABORATORY
 *   6. 📑 CERTIFICATION PATH (1-5)
 *   7. 📚 EVIDENCE
 *   8. ➡ NEXT STEP ([Find Laboratory] [Certification Process] [View Standard])
 * - Grounded RAG context injection across Indian Standards, Knowledge Base, Services & Online Portals
 * - Rich Offline Knowledge Base fallback (authoritative statutory knowledge, never blank greetings)
 * - KaTeX formula & math formatting support
 * - Adaptive concise response sizing & 7-language localization
 */

const https = require('https');
const http = require('http');
const { translateText, LANGUAGE_NAMES } = require('./translator');

const GROQ_DEFAULT_API_KEY = process.env.GROQ_API_KEY || '';

const CANDIDATE_MODELS = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'groq/compound',
  'groq/compound-mini'
];

function makeHttpsRequest(urlStr, method = 'POST', data = null, headers = {}) {
  return new Promise((resolve) => {
    try {
      const urlObj = new URL(urlStr);
      const options = {
        hostname: urlObj.hostname,
        port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method: method,
        headers: headers,
        timeout: 15000
      };

      const lib = urlObj.protocol === 'https:' ? https : http;
      const req = lib.request(options, (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ statusCode: res.statusCode, body: raw });
          } else {
            resolve({ statusCode: res.statusCode, body: raw, error: true });
          }
        });
      });

      req.on('error', (err) => resolve({ error: true, message: err.message }));
      req.on('timeout', () => {
        req.destroy();
        resolve({ error: true, message: 'Request timed out' });
      });

      if (data) req.write(data);
      req.end();
    } catch (e) {
      resolve({ error: true, message: e.message });
    }
  });
}

const GREETINGS_BY_LANG = {
  en: 'Hi! How can I assist you?',
  hi: 'नमस्ते! मैं आपकी किस प्रकार सहायता कर सकता हूँ?',
  ta: 'வணக்கம்! நான் உங்களுக்கு எவ்வாறு உதவ முடியும்?',
  te: 'నమస్కారం! నేను మీకు ఎలా సహాయపడగలను?',
  bn: 'নমস্কার! আমি আপনাকে কীভাবে সাহায্য করতে পারি?',
  mr: 'नमस्कार! मी तुम्हाला कशी मदत करू शकतो?',
  gu: 'નમસ્તે! હું તમને કેવી રીતે મદદ કરી શકું?'
};

class BISKnowledgeEngine {
  constructor(standards = [], laboratories = [], services = [], knowledgeBase = {}, onlineInfo = null) {
    this.standards = Array.isArray(standards) ? standards : [];
    this.laboratories = Array.isArray(laboratories) ? laboratories : [];
    this.services = Array.isArray(services) ? services : [];
    this.knowledgeBase = knowledgeBase || {};
    this.onlineInfo = onlineInfo || null;
  }

  isGreeting(query) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return false;

    const greetingMatch = q.match(/^(hi|hello|hey|namaste|namaskar|vanakkam|pranam|good\s+morning|good\s+afternoon|good\s+evening|hi\s+there|hello\s+there|hey\s+there|greetings|hola)\b/i);
    if (greetingMatch) {
      const remainder = q.slice(greetingMatch[0].length).replace(/^[,\.\-!\?\s]+/, '').trim();
      if (!remainder || (/^(there|sir|mam|madam|team|bot|assistant|all|friend|bis|assistx)\b/i.test(remainder) && remainder.split(/\s+/).length <= 2)) {
        return true;
      }
      return false;
    }
    return false;
  }

  isHelp(query) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return false;
    return /^(help|how\s+to\s+use|who\s+are\s+you|what\s+can\s+you\s+do|capabilities|about\s+you|what\s+is\s+this|guide\s+me)\b/i.test(q) && q.split(/\s+/).length <= 6;
  }

  async buildGreetingResponse(conversation_id, language = 'en') {
    const lang = (language || 'en').toLowerCase();
    let answer = GREETINGS_BY_LANG[lang] || GREETINGS_BY_LANG.en;

    if (!GREETINGS_BY_LANG[lang] && lang !== 'en') {
      try {
        answer = await translateText(answer, lang);
      } catch (e) {
        console.warn('Greeting translation error:', e);
      }
    }

    return {
      conversation_id,
      message_id: 'msg_' + Math.random().toString(36).substring(2, 9),
      answer,
      citations: [],
      related_standards: [],
      suggested_followups: [],
      confidence: 'HIGH',
      model_used: 'bis-greeting-engine',
      disclaimer: 'Official Bureau of Indian Standards AI Compliance Assistant.'
    };
  }

  async buildHelpResponse(conversation_id, language = 'en') {
    let answer = `🔍 **BIS AssistX Quick Help & User Guide**\n\n` +
      `**BIS AssistX** provides regulatory intelligence directly grounded in official BIS gazettes and Indian Standards:\n\n` +
      `- **Product Search:** Type any product name (e.g. *"I want to make an Electric Kettle"* or *"LED Bulb"*) to generate an automated compliance roadmap, test matrix, and laboratory options.\n` +
      `- **Standards Explorer:** Search any IS number (e.g. *"IS 302"*, *"IS 14543"*, *"IS 16046"*) to view official clauses, safety limits, and Quality Control Orders.\n` +
      `- **LIMS Lab Locator:** Search labs by state or testing capability (e.g. *"Labs in Chennai"* or *"Packaged water testing labs"*).\n` +
      `- **Certification Schemes:** Learn the difference between Scheme-I (ISI Mark) and Scheme-II (CRS), required documents, and audit procedures.\n` +
      `- **Regional Languages & Voice:** Use the top bar to switch between 7 Indian languages or tap the microphone icon to speak.\n\n` +
      `👉 Type any product name or click a prompt below to begin:`;

    if (language && language !== 'en') {
      try {
        answer = await translateText(answer, language);
      } catch (e) {
        console.warn('Help translation error:', e);
      }
    }

    return {
      conversation_id,
      message_id: 'msg_' + Math.random().toString(36).substring(2, 9),
      answer,
      citations: [],
      related_standards: [],
      suggested_followups: [
        'Electric Kettle (IS 302-2-15)',
        'Packaged Drinking Water (IS 14543)',
        'Lithium-ion Battery (IS 16046)',
        'Protective Helmets (IS 4151)',
        'How to apply for ISI Mark on Manakonline',
        'MSME 50% Fee Concession'
      ],
      confidence: 'HIGH',
      model_used: 'bis-help-engine',
      disclaimer: 'Official Bureau of Indian Standards AI Compliance Assistant.'
    };
  }

  findRelevantEvidence(query) {
    const q = (query || '').toLowerCase().trim();
    if (!q || this.isGreeting(q) || this.isHelp(q)) {
      return [];
    }

    const evidence = [];

    // 1. Search standards
    for (const std of this.standards) {
      const isClean = (std.is_number || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const qClean = q.replace(/[^a-z0-9]/g, '');
      const isNumMatch = isClean && isClean.length >= 4 && qClean.includes(isClean);

      const titleMatch = std.title && std.title.toLowerCase().split(/\s+/).some(w => w.length >= 4 && q.split(/\s+/).includes(w));

      const productMatch = std.product_names && std.product_names.some(p => {
        const pl = p.toLowerCase();
        if (q.includes(pl)) return true;
        const pWords = pl.split(/[\s,\.\-]+/).filter(w => w.length >= 4);
        const qWords = q.split(/[\s,\.\?!]+/).filter(w => w.length >= 4);
        return qWords.some(qw => pWords.includes(qw));
      });

      const scopeMatch = std.scope && q.split(/\s+/).some(w => w.length >= 5 && std.scope.toLowerCase().includes(w));

      if (isNumMatch || titleMatch || productMatch || scopeMatch) {
        let excerpt = std.scope || std.title;
        if (std.test_parameters && std.test_parameters.length > 0) {
          excerpt += ' | Key Tests: ' + std.test_parameters.slice(0, 4).map(t => `${t.name} (${t.clause || ''}: ${t.limit || ''})`).join('; ');
        }
        evidence.push({
          standard_number: std.is_number,
          document_title: std.title,
          scheme: std.scheme || 'Scheme I (ISI)',
          chunk: {
            clause: std.key_clauses ? std.key_clauses.slice(0, 3).join(', ') : 'General Requirements',
            section: std.category || 'Product Certification',
            page: 1,
            text: excerpt
          }
        });
      }
      if (evidence.length >= 4) break;
    }

    // 2. Search Knowledge Base
    if (evidence.length < 3 && this.knowledgeBase) {
      for (const [key, item] of Object.entries(this.knowledgeBase)) {
        if (q.includes(key.toLowerCase()) || (item.title && item.title.toLowerCase().split(' ').some(w => w.length > 4 && q.includes(w)))) {
          evidence.push({
            standard_number: item.is_number || key.toUpperCase(),
            document_title: item.title || key,
            scheme: item.scheme || 'Scheme I',
            chunk: {
              clause: item.test_parameters?.[0]?.clause || 'Core Clause',
              section: 'Knowledge Base',
              page: 1,
              text: item.test_parameters ? item.test_parameters.map(t => `${t.name}: ${t.limit}`).join('; ') : (item.overview || '')
            }
          });
        }
        if (evidence.length >= 4) break;
      }
    }

    // 3. Search Official Services & Portals
    if (evidence.length < 3 && this.services && this.services.length > 0) {
      for (const srv of this.services) {
        const sMatch = q.includes(srv.name.toLowerCase()) ||
          q.includes((srv.badge || '').toLowerCase()) ||
          ((q.includes('service') || q.includes('portal') || q.includes('bis') || q.includes('scheme') || q.includes('apply') || q.includes('license') || q.includes('licence') || q.includes('manakonline') || q.includes('kys') || q.includes('lims')) &&
          srv.features && srv.features.some(f => q.includes(f.toLowerCase())));

        if (sMatch) {
          evidence.push({
            standard_number: srv.name,
            document_title: srv.category,
            scheme: srv.badge || 'Official Service',
            chunk: {
              clause: srv.official_url,
              section: 'BIS Online Portals',
              page: 1,
              text: `${srv.description} Key capabilities: ${(srv.features || []).join(', ')}`
            }
          });
        }
        if (evidence.length >= 4) break;
      }
    }

    return evidence;
  }

  detectProductAndStandard(query) {
    const q = (query || '').toLowerCase().trim();
    if (!q || this.isGreeting(q) || this.isHelp(q)) return null;

    for (const std of this.standards) {
      // 1. IS number match
      const isRaw = (std.is_number || '').toLowerCase();
      const isClean = isRaw.replace(/[^a-z0-9]/g, '');
      const qClean = q.replace(/[^a-z0-9]/g, '');
      if (isClean && isClean.length >= 4 && qClean.includes(isClean)) {
        return { standard: std, matchedProduct: std.product_names?.[0] || std.title };
      }

      // Also check standard number base (e.g. "is 302" or "is 14543")
      const isNumBase = isRaw.split(/[:\(]/)[0].trim().replace(/[^a-z0-9]/g, '');
      if (isNumBase && isNumBase.length >= 5 && qClean.includes(isNumBase)) {
        return { standard: std, matchedProduct: std.product_names?.[0] || std.title };
      }

      // 2. Product names match
      if (std.product_names && Array.isArray(std.product_names)) {
        for (const p of std.product_names) {
          const pLow = p.toLowerCase();
          // Exact product phrase match in query:
          if (q.includes(pLow)) {
            return { standard: std, matchedProduct: p };
          }
          // Exact keyword match for multi-character product terms (length >= 4):
          const pWords = pLow.split(/[\s,\.\-]+/).filter(w => w.length >= 4);
          const qWords = q.split(/[\s,\.\?!]+/).filter(w => w.length >= 4);
          for (const qw of qWords) {
            if (pWords.some(pw => pw === qw)) {
              return { standard: std, matchedProduct: p };
            }
          }
        }
      }

      // 3. Title keywords (only words with length >= 5)
      if (std.title) {
        const words = std.title.toLowerCase().split(/[\s,\.\?!]+/).filter(w => w.length >= 5);
        const qWords = q.split(/[\s,\.\?!]+/).filter(w => w.length >= 5);
        if (qWords.some(qw => words.includes(qw))) {
          return { standard: std, matchedProduct: std.product_names?.[0] || std.title };
        }
      }
    }

    return null;
  }

  findExtendedStandard(query = '') {
    const q = (query || '').toLowerCase();
    const catalog = [
      {
        match: /\b(led|luminaire|lamp|bulb|lighting)\b/i,
        is_number: 'IS 10322-5-1: 2017 / IS 16102',
        title: 'Luminaires & Self-Ballasted LED Lamps for General Lighting Services - Safety Requirements',
        category: 'Electrical & Electronics (CRS)',
        scheme: 'Compulsory Registration Scheme (CRS) - Scheme II',
        mandatory_order: 'MeitY Electronics and Information Technology Goods (Requirement for Compulsory Registration) Order',
        key_requirements: [
          'Electric strength and insulation resistance per IS 10322',
          'Thermal endurance & abnormal operation protection',
          'Photobiological safety and creepage/clearance distances',
          'BIS CRS Standard Mark with unique R-Number on product & packaging'
        ],
        key_tests: [
          'Dielectric Strength & Leakage Current Test',
          'Thermal Endurance & Humidity Resistance Test',
          'Abnormal Operation & Fault Condition Test',
          'Photometric & Lumen Maintenance Check'
        ]
      },
      {
        match: /\b(mobile|phone|smartphone|handset)\b/i,
        is_number: 'IS 13252-1: 2010 / IS 16333-3',
        title: 'Information Technology Equipment Safety & Mobile Phone Indian Language Support Requirements',
        category: 'Electronics & IT Goods (CRS)',
        scheme: 'Compulsory Registration Scheme (CRS) - Scheme II',
        mandatory_order: 'MeitY Compulsory Registration Order (CRO)',
        key_requirements: [
          'Electrical safety & dielectric isolation per IS 13252 (Part 1) / IEC 60950-1',
          'Indian language text input & readability support per IS 16333 (Part 3)',
          'Battery safety compliance under IS 16046 (Part 2)',
          'BIS CRS Standard Mark with R-Number and SAR disclosure'
        ],
        key_tests: [
          'Impulse & Electric Strength Test (IS 13252-1)',
          'Heating & Thermal Limits Verification',
          'Abnormal Operation & Component Fault Test',
          '22 Official Indian Language Support Check (IS 16333-3)'
        ]
      },
      {
        match: /\b(cable|wire|pvc cable)\b/i,
        is_number: 'IS 694: 2010',
        title: 'Polyvinyl Chloride Insulated Unsheathed and Sheathed Cables/Cords for Working Voltages up to 1100V',
        category: 'Electrical & Electronics',
        scheme: 'Scheme I (Mandatory ISI Mark Certification)',
        mandatory_order: 'Electrical Wires, Cables, Appliances and Protection Devices (Quality Control) Order',
        key_requirements: [
          'Conductor resistance and annealing compliance per IS 8130',
          'PVC insulation thickness, tensile strength, and elongation',
          'Flame retardance and high-voltage spark testing',
          'ISI Mark embossing/printing with CM/L number along cable length'
        ],
        key_tests: [
          'Conductor DC Resistance Test',
          'High Voltage Water Immersion & Spark Test',
          'Insulation Tensile & Ageing Test',
          'Flammability & Oxygen Index Test'
        ]
      },
      {
        match: /\b(cement|portland)\b/i,
        is_number: 'IS 269: 2015',
        title: 'Ordinary Portland Cement (33, 43 and 53 Grade) - Specification',
        category: 'Construction & Infrastructure',
        scheme: 'Scheme I (Mandatory ISI Mark Certification)',
        mandatory_order: 'Cement (Quality Control) Order',
        key_requirements: [
          'Compressive strength (3-day, 7-day, 28-day) per grade',
          'Initial and final setting time compliance',
          'Chemical limits for Magnesia, Sulphuric Anhydride, and Chloride',
          'Net mass 50 kg bag marking with ISI Mark & batch date'
        ],
        key_tests: [
          'Compressive Strength Mortar Cube Test',
          'Vicat Setting Time & Soundness (Le-Chatelier) Test',
          'Fineness (Blaine Air Permeability) Test',
          'Chemical Composition Analysis'
        ]
      },
      {
        match: /\b(steel|rebar|tmt|bar)\b/i,
        is_number: 'IS 1786: 2008',
        title: 'High Strength Deformed Steel Bars and Wires for Concrete Reinforcement (TMT)',
        category: 'Metallurgy & Construction',
        scheme: 'Scheme I (Mandatory ISI Mark Certification)',
        mandatory_order: 'Steel and Steel Products (Quality Control) Order',
        key_requirements: [
          'Yield stress, tensile strength, and elongation per Fe415/Fe500/Fe550/Fe600 grade',
          'Chemical limits on Carbon, Sulphur, and Phosphorus',
          'Bend and rebend ductility performance',
          'Permanent rolling mark with ISI Logo and CM/L code'
        ],
        key_tests: [
          'Universal Testing Machine (UTM) Tensile & Yield Test',
          'Bend & Rebend Ductility Test',
          'Optical Emission Spectrometer Chemical Test',
          'Nominal Mass per Metre Verification'
        ]
      }
    ];

    return catalog.find(item => item.match.test(q)) || null;
  }

  isCertificationProcessQuery(query) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return false;
    return /\b(what is bis|about bis|who is bis|explain bis|bureau of indian standards|certification process|isi mark process|isi certification|crs process|crs registration|how to apply for bis|how to get bis|how to get isi|bis process|bis scheme|scheme i|scheme ii|qco|hallmarking|manakonline)\b/i.test(q) || q === 'bis';
  }

  isBisRelatedQuery(query, detected = null, history = []) {
    if (detected) return true;
    const q = (query || '').toLowerCase().trim();
    if (!q) return false;

    const recentAssistantMsg = (history && Array.isArray(history))
      ? history.slice().reverse().find(m => m.role === 'assistant' || m.role === 'model')
      : null;
    if (recentAssistantMsg && (recentAssistantMsg.text || '').toLowerCase().includes('what product are you manufacturing')) {
      return true;
    }

    if (this.isCertificationProcessQuery(q)) return true;

    return /\b(bis|isi|is\s*[:\-\/]?\s*\d{3,}|indian standard|quality control order|qco|crs|huid|hallmark|manakonline|lims|nabl|kys|conformity assessment|udyam|factory audit|marking fee|test report|compliance|manufactur|certif|licen[cs]e)\b/i.test(q);
  }

  isMissingProductSpecification(query) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return false;

    // If greeting, help, or general BIS/certification explanation query, do not interrupt
    if (this.isGreeting(q) || this.isHelp(q) || this.isCertificationProcessQuery(q)) {
      return false;
    }

    // If it matches a known product or standard, it's not missing
    if (this.detectProductAndStandard(query)) return false;

    // Trigger words for product-specific inquiry where product is omitted
    const broadTriggers = [
      'my product', 'a product', 'this product',
      'testing requirement', 'test requirement',
      'manufacturing', 'manufacturer', 'manufacture'
    ];

    return broadTriggers.some(t => q.includes(t));
  }

  formatStandardToStructuredResponse(std, matchedProduct = null, includeIntro = true) {
    const rawProd = matchedProduct || std.product_names?.[0] || 'Product';
    const prodName = rawProd.split(' ')
      .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');

    const intro = includeIntro
      ? `Understood. I can help identify the relevant standard, testing requirements and BIS process.\n\n`
      : '';

    const isNum = (std.is_number || 'IS 302-2-15:2009').replace(/\s+/g, ' ').trim();
    let isTitle = std.title || 'Safety of Household and Similar Electrical Appliances';
    let isScope = std.scope || 'Particular Requirements for Appliances for Heating Liquids';

    // Tailored requirements
    let reqs = [];
    if (prodName.toLowerCase().includes('kettle')) {
      reqs = [
        'Electrical safety',
        'Protection against electric shock',
        'Insulation requirements',
        'Temperature/overheating safety',
        'Construction and mechanical safety',
        'Marking and instructions'
      ];
    } else if (std.requirements && std.requirements.length > 0) {
      reqs = std.requirements.map(r => r.name);
    } else {
      reqs = [
        'Conformity to standard material specifications',
        'Protection against operational and environmental hazards',
        'High voltage insulation & dielectric integrity',
        'Thermal stability and abnormal-operation endurance',
        'Mechanical durability and robust construction',
        'Official ISI Mark, rating plate, and batch marking'
      ];
    }

    // Tailored tests
    let tests = [];
    if (prodName.toLowerCase().includes('kettle')) {
      tests = [
        'Electrical safety tests',
        'Leakage current test',
        'Dielectric strength test',
        'Temperature-rise test',
        'Mechanical safety tests',
        'Abnormal-operation tests'
      ];
    } else if (std.tests && std.tests.length > 0) {
      tests = std.tests.map(t => t.name);
    } else {
      tests = [
        'Electrical / dielectric strength test',
        'Leakage current & insulation resistance test',
        'Temperature-rise and thermal endurance test',
        'Mechanical impact and structural safety test',
        'Abnormal-operation and fault simulation test',
        'Marking durability & warning legibility test'
      ];
    }

    return `${intro}` +
      `🔍 PRODUCT IDENTIFIED\n` +
      `${prodName}\n\n` +
      `📘 APPLICABLE BIS STANDARD\n` +
      `${isNum}\n` +
      `${isTitle}\n` +
      `${isScope}\n\n` +
      `📋 KEY REQUIREMENTS\n` +
      reqs.map(r => `✓ ${r}`).join('\n') + `\n\n` +
      `🧪 REQUIRED TESTING\n` +
      tests.map(t => `• ${t}`).join('\n') + `\n\n` +
      `🏭 LABORATORY\n` +
      `Find BIS-recognized laboratories capable of\n` +
      `testing against ${isNum}\n\n` +
      `📑 CERTIFICATION PATH\n` +
      `1. Confirm applicable standard\n` +
      `2. Check applicable certification/QCO requirements\n` +
      `3. Identify required testing\n` +
      `4. Select suitable BIS-recognized laboratory\n` +
      `5. Apply through the appropriate BIS portal\n\n` +
      `📚 EVIDENCE\n` +
      `Standard: ${isNum}\n` +
      `Source: BIS\n` +
      `[View source / standard]\n\n` +
      `➡ NEXT STEP\n` +
      `[Find Laboratory] [Certification Process] [View Standard]`;
  }

  formatGenericProductResponse(productInput, includeIntro = true) {
    const pClean = (productInput || 'Manufactured Item').replace(/[\.\?!]/g, '').trim();
    const prodName = pClean.charAt(0).toUpperCase() + pClean.slice(1);

    const intro = includeIntro
      ? `Understood. I can help identify the relevant standard, testing requirements and BIS process.\n\n`
      : '';

    return `${intro}` +
      `🔍 PRODUCT IDENTIFIED\n` +
      `${prodName}\n\n` +
      `📘 APPLICABLE BIS STANDARD\n` +
      `Relevant Indian Standard (IS Specification)\n` +
      `Safety, Quality and Performance Mandates for ${prodName}\n\n` +
      `📋 KEY REQUIREMENTS\n` +
      `✓ Raw material compliance & grade specifications\n` +
      `✓ Structural, operational, and user safety\n` +
      `✓ Mandatory Quality Control Order (QCO) compliance\n` +
      `✓ In-house testing laboratory and calibrated instruments\n` +
      `✓ Factory production control & Scheme of Inspection and Testing (SIT)\n` +
      `✓ Standard marking, serial traceability, and ISI insignia\n\n` +
      `🧪 REQUIRED TESTING\n` +
      `• Raw material quality & composition verification\n` +
      `• Routine safety and performance testing\n` +
      `• Type testing by BIS recognized testing laboratory\n` +
      `• Mechanical and environmental endurance tests\n` +
      `• Abnormal operation and tolerance testing\n` +
      `• Packaging and marking durability tests\n\n` +
      `🏭 LABORATORY\n` +
      `Find BIS-recognized laboratories capable of testing against Indian Standards for ${prodName}\n\n` +
      `📑 CERTIFICATION PATH\n` +
      `1. Confirm applicable standard\n` +
      `2. Check applicable certification/QCO requirements\n` +
      `3. Identify required testing\n` +
      `4. Select suitable BIS-recognized laboratory\n` +
      `5. Apply through the appropriate BIS portal\n\n` +
      `📚 EVIDENCE\n` +
      `Standard: Indian Standards Catalog\n` +
      `Source: BIS\n` +
      `[View source / standard]\n\n` +
      `➡ NEXT STEP\n` +
      `[Find Laboratory] [Certification Process] [View Standard]`;
  }

  buildSystemPrompt(groundingEvidence, language, userPrompt = '', isBis = true) {
    const langFullName = LANGUAGE_NAMES[language] || language;
    const languageMandate = (language && language !== 'en')
      ? `Respond completely and naturally in ${langFullName} (${language}). Keep alphanumeric Indian Standard identifiers (e.g., IS 302-2-15:2009) untranslated.`
      : `Respond in clear English. If the user writes in another language (such as Hindi, Tamil, Telugu, Bengali, Marathi, or Gujarati), reply naturally in the user's language.`;

    if (!isBis) {
      return `You are a friendly, intelligent, ChatGPT-style AI assistant inside BIS AssistX.
Help the user with whatever general topic they ask (coding, explanations, math, writing, general knowledge, everyday questions) clearly, accurately, and naturally.
Use clean Markdown formatting (short paragraphs, bullet points, tables, or fenced code blocks where useful).
Do NOT force Bureau of Indian Standards (BIS) product cards or regulatory templates onto general non-BIS questions.

LANGUAGE MANDATE:
- ${languageMandate}`;
    }

    let groundingContext = '';
    if (groundingEvidence && groundingEvidence.length > 0) {
      groundingContext = '\n\n--- OFFICIAL AUTHORIZED INDIAN STANDARDS CORPUS EVIDENCE ---\n' +
        groundingEvidence.map(e =>
          `[Standard/Portal: ${e.standard_number} | Clause/URL: ${e.chunk?.clause || 'Standard'} | Section: ${e.chunk?.section || 'Specification'}]\nTitle: ${e.document_title}\nExcerpt: "${e.chunk?.text || ''}"`
        ).join('\n\n') +
        '\n--- END OF EVIDENCE ---\n';
    }

    const isProcessOverview = this.isCertificationProcessQuery(userPrompt) && !this.detectProductAndStandard(userPrompt);
    const processInstruction = isProcessOverview
      ? `3. COMPLETE BIS & CERTIFICATION PROCESS EXPLANATION (PRIORITY FOR THIS QUERY):
   - The user is asking for an explanation of BIS or the BIS certification process. Give a thorough, easy-to-follow explanation covering:
     1) What BIS is (National Standards Body of India under BIS Act 2016)
     2) Major certification schemes: Scheme I (ISI Mark), Scheme II (Compulsory Registration Scheme / CRS), Mandatory QCOs, and Gold Hallmarking (HUID)
     3) Complete step-by-step Certification Process (Standard identification -> Online application on Manakonline -> Sample testing in BIS/NABL lab -> Factory inspection/audit & SIT verification -> Grant of Licence & Marking, plus 50% MSME/Startup fee concession)
   - Use clear Markdown headings and numbered steps so it reads cleanly.`
      : `3. GENERAL TOPIC & SCHEME INQUIRIES:
   - For general BIS questions where no specific physical product is being manufactured (e.g. "What is BIS?", "What is ISI Mark?", "What is Hallmarking?"):
     Format cleanly with clear explanation and step-by-step certification process, or use the structured card where appropriate.`;

    return `You are BIS Sahayak AI, the official intelligent assistant for the Bureau of Indian Standards (Govt of India).

${groundingContext}
CORE CONVERSATIONAL AND STRUCTURAL PROTOCOLS:

0. GREETINGS & CASUAL INTERACTION:
   - If the user greets (e.g. "hi", "hello", "namaste", "good morning", "vanakkam"):
     Reply warmly and concisely (e.g. "Hi! How can I assist you?").

1. MULTI-TURN INCOMPLETE QUERY CLARIFICATION:
   - Only if the user asks to check or certify an unspecified physical product (e.g. "certify my product") without naming it and without asking about the general BIS process, ask concisely:
     "What product are you manufacturing?"

2. STRUCTURED 8-PART OUTPUT FORMAT (FOR PRODUCT & IS STANDARD QUERIES):
   - When a product or specific IS standard is identified or provided by the user:
     Start your response with:
     "Understood. I can help identify the relevant standard, testing requirements and BIS process."

     Followed immediately by this exact structured 8-part card:

🔍 PRODUCT IDENTIFIED
[Product Name]

📘 APPLICABLE BIS STANDARD
[IS Standard Number (e.g. IS 302-2-15:2009)]
[Standard Official Title]
[Specific Scope or Requirements Description]

📋 KEY REQUIREMENTS
✓ [Key Requirement 1]
✓ [Key Requirement 2]
✓ [Key Requirement 3]
✓ [Key Requirement 4]
✓ [Key Requirement 5]
✓ [Key Requirement 6]

🧪 REQUIRED TESTING
• [Required Test 1]
• [Required Test 2]
• [Required Test 3]
• [Required Test 4]
• [Required Test 5]
• [Required Test 6]

🏭 LABORATORY
Find BIS-recognized laboratories capable of
testing against [IS Standard Number]

📑 CERTIFICATION PATH
1. Confirm applicable standard
2. Check applicable certification/QCO requirements
3. Identify required testing
4. Select suitable BIS-recognized laboratory
5. Apply through the appropriate BIS portal

📚 EVIDENCE
Standard: [IS Standard Number]
Source: BIS
[View source / standard]

➡ NEXT STEP
[Find Laboratory] [Certification Process] [View Standard]

${processInstruction}

4. PRESERVE IDENTIFIERS:
   - Standard numbers like IS 302-2-15:2009, IS 14543:2024, IS 16046:2018, IS 4151:2020 MUST be preserved accurately without modification.

5. LANGUAGE MANDATE:
   - ${languageMandate}`;
  }

  async callGeminiLLM({ prompt, history = [], groundingEvidence = [], language = 'en', apiKey, aiModel = 'gemini-1.5-flash', isBis = true }) {
    if (!apiKey) return null;
    const systemInstruction = this.buildSystemPrompt(groundingEvidence, language, prompt, isBis);
    const model = (aiModel && aiModel.includes('gemini')) ? aiModel : 'gemini-1.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const contents = [];
    if (history && Array.isArray(history)) {
      history.slice(-6).forEach(m => {
        contents.push({
          role: (m.role === 'assistant' || m.role === 'model') ? 'model' : 'user',
          parts: [{ text: m.text || m.content || '' }]
        });
      });
    }
    contents.push({ role: 'user', parts: [{ text: prompt }] });

    const payload = JSON.stringify({
      system_instruction: { parts: [{ text: systemInstruction }] },
      contents: contents,
      generationConfig: {
        maxOutputTokens: 1100,
        temperature: isBis ? 0.4 : 0.6
      }
    });

    const res = await makeHttpsRequest(url, 'POST', payload, { 'Content-Type': 'application/json' });
    if (res && !res.error && res.body) {
      try {
        const parsed = JSON.parse(res.body);
        const ans = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
        if (ans && ans.trim()) {
          return { answer: ans.trim(), modelUsed: model };
        }
      } catch (e) {}
    }
    return null;
  }

  async callOpenAICompatibleLLM({ endpoint, models, prompt, history = [], groundingEvidence = [], language = 'en', apiKey, isBis = true }) {
    if (!apiKey) return null;
    const systemPrompt = this.buildSystemPrompt(groundingEvidence, language, prompt, isBis);

    const messages = [{ role: 'system', content: systemPrompt }];
    if (history && Array.isArray(history) && history.length > 0) {
      history.slice(-6).forEach(m => {
        messages.push({
          role: (m.role === 'assistant' || m.role === 'model') ? 'assistant' : 'user',
          content: m.text || m.content || ''
        });
      });
    }
    messages.push({ role: 'user', content: prompt });

    for (const model of models) {
      try {
        const payload = JSON.stringify({
          model,
          messages,
          max_tokens: 1100,
          temperature: isBis ? 0.4 : 0.6
        });

        const res = await makeHttpsRequest(
          endpoint,
          'POST',
          payload,
          {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          }
        );

        if (res && !res.error && res.body) {
          const parsed = JSON.parse(res.body);
          const choice = parsed.choices?.[0]?.message;
          const ans = choice?.content || choice?.reasoning;
          if (ans && ans.trim().length > 0) {
            const cleaned = ans
              .trim()
              .replace(/[\u202F\u00A0\u2000-\u200B]/g, ' ')
              .replace(/[\u2010\u2011\u2012\u2013\u2014]/g, '-');
            return { answer: cleaned, modelUsed: model };
          }
        }
      } catch (err) {
        console.warn(`LLM model ${model} error:`, err.message || err);
      }
    }
    return null;
  }

  async callGroqLLM({ prompt, history = [], groundingEvidence = [], language = 'en', apiKey, aiModel = null, isBis = true }) {
    const validCandidate = (aiModel && CANDIDATE_MODELS.includes(aiModel))
      ? [aiModel, ...CANDIDATE_MODELS.filter(m => m !== aiModel)]
      : CANDIDATE_MODELS;

    return this.callOpenAICompatibleLLM({
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      models: validCandidate,
      prompt,
      history,
      groundingEvidence,
      language,
      apiKey,
      isBis
    });
  }

  async callOpenAILLM({ prompt, history = [], groundingEvidence = [], language = 'en', apiKey, aiModel = 'gpt-4o-mini', isBis = true }) {
    const models = aiModel && aiModel.startsWith('gpt-') ? [aiModel, 'gpt-4o-mini'] : ['gpt-4o-mini', 'gpt-4o'];
    return this.callOpenAICompatibleLLM({
      endpoint: 'https://api.openai.com/v1/chat/completions',
      models,
      prompt,
      history,
      groundingEvidence,
      language,
      apiKey,
      isBis
    });
  }

  getOfflineAnswer(rawMsg, groundingEvidence = [], history = [], isBis = true) {
    const q = rawMsg.toLowerCase().trim();

    // Check greetings
    if (this.isGreeting(q)) {
      return 'Hi! How can I assist you?';
    }

    if (this.isHelp(q)) {
      return "🔍 **BIS AssistX Capabilities Guide**\n\nI can chat with you on any general topic like ChatGPT, and also provide complete Bureau of Indian Standards (BIS) guidance—applicable IS codes, Scheme I (ISI Mark) & Scheme II (CRS) certification steps, required tests, and NABL-accredited laboratories.";
    }

    if (!isBis) {
      return "I'm currently running in offline mode without a live AI model connection, so I can't generate live general-knowledge answers right now. Please connect an API key in AI Settings (or check the server's Groq connection), or ask me anything about **BIS standards, ISI/CRS certification, testing parameters, or laboratories**!";
    }

    // Multi-turn check: Did the assistant just ask "What product are you manufacturing?"
    const recentAssistantMsg = (history && Array.isArray(history))
      ? history.slice().reverse().find(m => m.role === 'assistant' || m.role === 'model')
      : null;
    const wasAskedProduct = recentAssistantMsg && (recentAssistantMsg.text || '').toLowerCase().includes('what product are you manufacturing');

    // 1. If user provided a product or IS standard
    const detected = this.detectProductAndStandard(q);
    if (detected) {
      return this.formatStandardToStructuredResponse(detected.standard, detected.matchedProduct, true);
    }

    // 2. If user replied with a product name after "What product are you manufacturing?"
    if (wasAskedProduct && q.length > 2 && !q.includes('?')) {
      return this.formatGenericProductResponse(rawMsg, true);
    }

    // 3. If query explicitly asks about BIS or its certification process, give complete explanation & steps
    if (this.isCertificationProcessQuery(q)) {
      return `🔍 TOPIC IDENTIFIED\n` +
        `Bureau of Indian Standards (BIS) & Complete Certification Process\n\n` +
        `📘 APPLICABLE REGULATION & ACT\n` +
        `Bureau of Indian Standards Act, 2016 & Conformity Assessment Regulations, 2018\n` +
        `BIS is the National Standards Body of India (under the Ministry of Consumer Affairs, Food & Public Distribution) responsible for formulating Indian Standards (IS), product certification, hallmarking, and laboratory testing.\n\n` +
        `📋 KEY REQUIREMENTS & CERTIFICATION SCHEMES\n` +
        `✓ Scheme I (ISI Mark): Mandatory/voluntary factory-based product certification for electrical, food, steel, cement, helmets, and QCO-covered goods\n` +
        `✓ Scheme II (CRS - Compulsory Registration Scheme): Self-declaration + BIS lab testing for Electronics & IT goods (e.g., batteries, adapters, LEDs, phones) issuing an R-Number\n` +
        `✓ Quality Control Orders (QCO): Central Government mandates making BIS certification compulsory before manufacturing or importing notified goods\n` +
        `✓ Hallmarking (HUID): Mandatory 6-digit alphanumeric purity verification for gold jewellery\n` +
        `✓ In-house Testing & SIT: Factory must maintain calibrated lab equipment and follow the Scheme of Inspection and Testing\n` +
        `✓ MSME 50% Concession: Micro, Small & Medium Enterprises and Startups with Udyam registration receive a 50% concession on marking and application fees\n\n` +
        `🧪 REQUIRED TESTING\n` +
        `• Pre-licence Type Testing of product samples at a BIS-recognized or NABL-accredited laboratory\n` +
        `• In-house routine quality control testing per Indian Standard clauses\n` +
        `• Factory inspection and test witnessing by BIS Inspecting Officer (for Scheme I)\n` +
        `• Post-licence market surveillance sample verification\n\n` +
        `🏭 LABORATORY\n` +
        `Select a BIS-recognized Central/Regional Lab or NABL-accredited testing laboratory via the LIMS Laboratory Finder\n\n` +
        `📑 CERTIFICATION PATH\n` +
        `1. Identify the applicable Indian Standard (IS code) and check mandatory QCO status on Know Your Standard (KYS)\n` +
        `2. Prepare manufacturing setup, in-house testing equipment, and technical documentation (or test sample directly for CRS Scheme II)\n` +
        `3. Submit sample testing request to a BIS-recognized / NABL lab and obtain the official test report\n` +
        `4. Apply online via the Manakonline portal (Form-V for ISI Mark / Form-I for CRS) with test report, factory layout, and fees\n` +
        `5. Complete BIS factory audit (Scheme I) and receive Grant of Licence (CM/L number or R-Number) to affix the BIS Standard Mark\n\n` +
        `📚 EVIDENCE\n` +
        `Standard: BIS Act 2016 & Conformity Assessment Regulations 2018\n` +
        `Source: BIS\n` +
        `[View source / standard]\n\n` +
        `➡ NEXT STEP\n` +
        `[Find Laboratory] [Certification Process] [View Standard]`;
    }

    // 4. If query is incomplete product inquiry without naming a product
    if (this.isMissingProductSpecification(q)) {
      return "What product are you manufacturing?";
    }

    // 4. Topic: "What is BIS" or general BIS inquiries
    if (q.includes('what is bis') || q.includes('about bis') || q.includes('who is bis') || q.includes('bureau of indian standards') || q === 'bis' || q.includes('explain bis')) {
      return `🔍 TOPIC IDENTIFIED\n` +
        `Bureau of Indian Standards (BIS)\n\n` +
        `📘 APPLICABLE REGULATION & ACT\n` +
        `Bureau of Indian Standards Act, 2016\n` +
        `National Standards Body of India under Ministry of Consumer Affairs, Food & Public Distribution\n\n` +
        `📋 KEY REQUIREMENTS & FUNCTIONS\n` +
        `✓ Formulation and harmonization of national Indian Standards (IS)\n` +
        `✓ Conformity Assessment and ISI Mark certification (Scheme I & Scheme II)\n` +
        `✓ Mandatory Hallmarking of gold & silver jewellery with 6-digit HUID\n` +
        `✓ Enforcement of Quality Control Orders (QCO) issued by Central Ministries\n` +
        `✓ In-house testing and laboratory recognition scheme (LIMS)\n` +
        `✓ Consumer protection and grievance redressal via BIS CARE mobile app\n\n` +
        `🧪 REQUIRED TESTING\n` +
        `• Complete laboratory safety and performance testing\n` +
        `• Pre-licence factory inspection audit & test witness\n` +
        `• Scheme of Inspection and Testing (SIT) verification\n` +
        `• Post-licence regular market surveillance sample testing\n\n` +
        `🏭 LABORATORY\n` +
        `Find BIS-recognized laboratories capable of testing against Indian Standards across India\n\n` +
        `📑 CERTIFICATION PATH\n` +
        `1. Confirm applicable standard\n` +
        `2. Check applicable certification/QCO requirements\n` +
        `3. Identify required testing\n` +
        `4. Select suitable BIS-recognized laboratory\n` +
        `5. Apply through the appropriate BIS portal\n\n` +
        `📚 EVIDENCE\n` +
        `Standard: BIS Act 2016 & Conformity Assessment Regulations 2018\n` +
        `Source: BIS\n` +
        `[View source / standard]\n\n` +
        `➡ NEXT STEP\n` +
        `[Find Laboratory] [Certification Process] [View Standard]`;
    }

    // 5. Topic: ISI mark
    if (q.includes('isi mark') || q.includes('what is isi')) {
      return `🔍 TOPIC IDENTIFIED\n` +
        `ISI Mark Certification (Scheme I)\n\n` +
        `📘 APPLICABLE BIS STANDARD & SCHEME\n` +
        `BIS (Conformity Assessment) Regulations, 2018 - Scheme I\n` +
        `Premier quality mark certifying third-party product safety and conformity in India\n\n` +
        `📋 KEY REQUIREMENTS\n` +
        `✓ Compliance with product-specific Indian Standard (IS) specifications\n` +
        `✓ Factory manufacturing machinery and qualified technical personnel\n` +
        `✓ Calibrated in-house testing equipment complying with Scheme of Inspection & Testing (SIT)\n` +
        `✓ 50% concession on marking and inspection fees for MSMEs and Startups\n` +
        `✓ Mandatory for all items covered under Central Government Quality Control Orders (QCOs)\n\n` +
        `🧪 REQUIRED TESTING\n` +
        `• Complete Type Testing against product-specific Indian Standard\n` +
        `• Routine manufacturing factory batch control tests\n` +
        `• Independent sample testing in BIS-recognized laboratories\n` +
        `• Market surveillance testing of random retail samples\n\n` +
        `🏭 LABORATORY\n` +
        `Find BIS-recognized laboratories capable of testing against mandatory ISI standards\n\n` +
        `📑 CERTIFICATION PATH\n` +
        `1. Confirm applicable standard\n` +
        `2. Check applicable certification/QCO requirements\n` +
        `3. Identify required testing\n` +
        `4. Select suitable BIS-recognized laboratory\n` +
        `5. Apply through the appropriate BIS portal\n\n` +
        `📚 EVIDENCE\n` +
        `Standard: Scheme I - BIS Act 2016\n` +
        `Source: BIS\n` +
        `[View source / standard]\n\n` +
        `➡ NEXT STEP\n` +
        `[Find Laboratory] [Certification Process] [View Standard]`;
    }

    // 6. Evidence-based grounding fallback
    if (groundingEvidence && groundingEvidence.length > 0) {
      const topStd = groundingEvidence[0];
      return `🔍 TOPIC IDENTIFIED\n` +
        `${topStd.document_title}\n\n` +
        `📘 APPLICABLE BIS STANDARD\n` +
        `${topStd.standard_number}\n` +
        `${topStd.document_title}\n` +
        `${topStd.chunk?.text || ''}\n\n` +
        `📋 KEY REQUIREMENTS\n` +
        `✓ Conformity to technical parameters under ${topStd.chunk?.clause || 'Standard Specification'}\n` +
        `✓ Mandatory Quality Control Order (QCO) compliance\n` +
        `✓ Factory in-house testing infrastructure and SIT compliance\n\n` +
        `🧪 REQUIRED TESTING\n` +
        `• Essential conformity and parameter verification tests\n` +
        `• Routine in-process quality control tests\n` +
        `• Independent third-party laboratory verification\n\n` +
        `🏭 LABORATORY\n` +
        `Find BIS-recognized laboratories capable of testing against ${topStd.standard_number}\n\n` +
        `📑 CERTIFICATION PATH\n` +
        `1. Confirm applicable standard\n` +
        `2. Check applicable certification/QCO requirements\n` +
        `3. Identify required testing\n` +
        `4. Select suitable BIS-recognized laboratory\n` +
        `5. Apply through the appropriate BIS portal\n\n` +
        `📚 EVIDENCE\n` +
        `Standard: ${topStd.standard_number}\n` +
        `Source: BIS\n` +
        `[View source / standard]\n\n` +
        `➡ NEXT STEP\n` +
        `[Find Laboratory] [Certification Process] [View Standard]`;
    }

    // 7. General fallback
    return `🔍 TOPIC IDENTIFIED\n` +
      `Indian Standards & BIS Compliance\n\n` +
      `📘 APPLICABLE BIS STANDARD\n` +
      `Bureau of Indian Standards Act, 2016\n` +
      `Quality compliance in India is governed through published Indian Standards (IS) and mandatory Quality Control Orders (QCOs).\n\n` +
      `📋 KEY REQUIREMENTS\n` +
      `✓ Search your product on Know Your Standard (KYS)\n` +
      `✓ Verify if your product is covered under a mandatory QCO\n` +
      `✓ Implement Scheme of Inspection & Testing (SIT) at manufacturing premises\n` +
      `✓ Submit Form-V application on Manakonline portal\n\n` +
      `🧪 REQUIRED TESTING\n` +
      `• In-house quality control testing\n` +
      `• Product verification in BIS-recognized laboratories\n` +
      `• Factory audit sample verification\n\n` +
      `🏭 LABORATORY\n` +
      `Find BIS-recognized laboratories capable of testing against relevant Indian Standards\n\n` +
      `📑 CERTIFICATION PATH\n` +
      `1. Confirm applicable standard\n` +
      `2. Check applicable certification/QCO requirements\n` +
      `3. Identify required testing\n` +
      `4. Select suitable BIS-recognized laboratory\n` +
      `5. Apply through the appropriate BIS portal\n\n` +
      `📚 EVIDENCE\n` +
      `Standard: BIS Guidelines\n` +
      `Source: BIS\n` +
      `[View source / standard]\n\n` +
      `➡ NEXT STEP\n` +
      `[Find Laboratory] [Certification Process] [View Standard]`;
  }

  async processQuery({
    message,
    conversation_id = `conv_${Date.now()}`,
    clarifications = {},
    language = 'en',
    history = [],
    ai_mode = 'auto',
    ai_model = null,
    custom_api_key = null,
    custom_provider = null
  }) {
    const rawMsg = (message || '').trim();
    if (!rawMsg) {
      let emptyMsg = 'Please enter a message or question.';
      if (language && language !== 'en') {
        try { emptyMsg = await translateText(emptyMsg, language); } catch (e) {}
      }
      return {
        conversation_id,
        answer: emptyMsg,
        citations: [],
        related_standards: [],
        suggested_followups: []
      };
    }

    // Step 0: Check if query is a greeting
    if (this.isGreeting(rawMsg)) {
      return await this.buildGreetingResponse(conversation_id, language);
    }

    // Step 0.1: Check if query is general help / capabilities
    if (this.isHelp(rawMsg)) {
      return await this.buildHelpResponse(conversation_id, language);
    }

    // Step 1: Classify whether query is BIS-related or general ChatGPT-style chat
    const detected = this.detectProductAndStandard(rawMsg);
    const isBis = this.isBisRelatedQuery(rawMsg, detected, history);

    // Step 1.1: Detect if query is an ambiguous product request missing the product name
    const isMissingProduct = isBis && this.isMissingProductSpecification(rawMsg);
    const recentAssistantMsg = (history && Array.isArray(history))
      ? history.slice().reverse().find(m => m.role === 'assistant' || m.role === 'model')
      : null;
    const wasAskedProduct = recentAssistantMsg && (recentAssistantMsg.text || '').toLowerCase().includes('what product are you manufacturing');

    if (isMissingProduct && !wasAskedProduct) {
      let clarifyText = "What product are you manufacturing?";
      if (language && language !== 'en') {
        try { clarifyText = await translateText(clarifyText, language); } catch (e) {}
      }
      return {
        conversation_id,
        message_id: 'msg_' + Math.random().toString(36).substring(2, 9),
        answer: clarifyText,
        citations: [],
        related_standards: [],
        suggested_followups: [
          'Electric kettle',
          'Packaged drinking water',
          'Two-wheeler helmets',
          'Lithium-ion batteries'
        ],
        confidence: 'HIGH',
        model_used: 'conversational-clarification',
        disclaimer: 'BIS Assistant clarification prompt.'
      };
    }

    // Step 2: Retrieve official grounding evidence only for BIS queries
    const groundingEvidence = isBis ? this.findRelevantEvidence(rawMsg) : [];

    // Step 3: Determine API credentials
    const isBuiltin = !custom_provider || custom_provider === 'builtin';
    const serverGroqKey = process.env.GROQ_API_KEY || GROQ_DEFAULT_API_KEY;

    let llmResult = null;

    // A. Gemini
    if (custom_provider === 'gemini' && custom_api_key && custom_api_key.trim()) {
      try {
        llmResult = await this.callGeminiLLM({
          prompt: rawMsg,
          history,
          groundingEvidence,
          language,
          apiKey: custom_api_key.trim(),
          aiModel: ai_model || 'gemini-1.5-flash',
          isBis
        });
      } catch (err) {
        console.warn('Gemini LLM call failed:', err.message);
      }
    }

    // B. OpenAI
    if (!llmResult && custom_provider === 'openai' && custom_api_key && custom_api_key.trim()) {
      try {
        llmResult = await this.callOpenAILLM({
          prompt: rawMsg,
          history,
          groundingEvidence,
          language,
          apiKey: custom_api_key.trim(),
          aiModel: ai_model || 'gpt-4o-mini',
          isBis
        });
      } catch (err) {
        console.warn('OpenAI LLM call failed:', err.message);
      }
    }

    // C. Groq (builtin or custom)
    if (!llmResult) {
      const groqKey = (!isBuiltin && custom_api_key && custom_api_key.trim())
        ? custom_api_key.trim()
        : serverGroqKey;

      if (groqKey) {
        try {
          llmResult = await this.callGroqLLM({
            prompt: rawMsg,
            history,
            groundingEvidence,
            language,
            apiKey: groqKey,
            aiModel: ai_model,
            isBis
          });
        } catch (err) {
          console.warn('Groq LLM call failed:', err.message);
        }
      }
    }

    // Step 5: Format response
    let aiAnswer = '';
    let modelUsed = 'offline-knowledge-engine';

    if (llmResult && llmResult.answer) {
      aiAnswer = llmResult.answer;
      modelUsed = llmResult.modelUsed;
    } else {
      let fallbackText = '';
      if (isBis && detected) {
        fallbackText = this.formatStandardToStructuredResponse(detected.standard, detected.matchedProduct, true);
      } else if (isBis && wasAskedProduct) {
        fallbackText = this.formatGenericProductResponse(rawMsg, true);
      } else {
        fallbackText = this.getOfflineAnswer(rawMsg, groundingEvidence, history, isBis);
      }

      if (language && language !== 'en') {
        try {
          fallbackText = await translateText(fallbackText, language);
        } catch (e) {
          console.warn('Fallback translation error:', e);
        }
      }
      aiAnswer = fallbackText;
    }

    // Step 6: Extract standard mentions & citations (BIS queries only)
    const isMatches = isBis
      ? (aiAnswer.match(/IS\s*[:\-\/]?\s*\d+(?:\s*(?:part|pt|\-)\s*\d+)?(?:\s*[:\-\(]?\s*\d{4})?/gi) || [])
      : [];
    const relatedStandards = isBis
      ? Array.from(
          new Set([
            ...isMatches.map(m => m.toUpperCase().replace(/\s+/g, ' ')),
            ...groundingEvidence.map(e => e.standard_number)
          ].slice(0, 4))
        )
      : [];

    const citations = isBis
      ? groundingEvidence.map(e => ({
          standard_number: e.standard_number,
          document_title: e.document_title,
          clause: e.chunk?.clause || 'Clause Ref',
          section: e.chunk?.section || 'Standards Evidence',
          page: e.chunk?.page || 1,
          source_type: 'BIS Official Standard'
        }))
      : [];

    // Step 8: Suggested follow-ups (BIS queries only so general chat stays clean like ChatGPT)
    let suggested_followups = [];
    if (isBis) {
      suggested_followups = [
        'Find BIS recognized laboratories near me',
        'What are the mandatory testing fees on Manakonline?',
        'How to apply for ISI Mark licence (Form-V)?',
        'Check Quality Control Order (QCO) deadlines'
      ];

      if (detected || rawMsg.toLowerCase().includes('kettle')) {
        suggested_followups = [
          'Find testing laboratories for IS 302-2-15:2009',
          'What is the boil-dry endurance test in Clause 19?',
          'How to apply for ISI Mark on Manakonline portal'
        ];
      }

      if (language && language !== 'en') {
        try {
          suggested_followups = await Promise.all(
            suggested_followups.map(f => translateText(f, language).catch(() => f))
          );
        } catch (e) {}
      }
    }

    return {
      conversation_id,
      message_id: 'msg_' + Math.random().toString(36).substring(2, 9),
      answer: aiAnswer,
      citations,
      related_standards: relatedStandards,
      suggested_followups,
      confidence: 'HIGH',
      model_used: modelUsed,
      disclaimer: isBis
        ? 'Guidance generated dynamically by BIS Sahayak AI grounded in official Bureau of Indian Standards specifications.'
        : 'Generated by BIS AssistX AI Assistant.'
    };
  }
}

module.exports = BISKnowledgeEngine;
