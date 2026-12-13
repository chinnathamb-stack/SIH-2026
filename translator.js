/**
 * BIS AI Intelligent Assistant - Universal Translation Helper
 * Supports 7 Official Languages:
 * en, hi, ta, te, bn, mr, gu
 */

const https = require('https');

const LANGUAGE_NAMES = {
  en: 'English',
  hi: 'Hindi (हिंदी)',
  ta: 'Tamil (தமிழ்)',
  te: 'Telugu (తెలుగు)',
  bn: 'Bengali (বাংলা)',
  mr: 'Marathi (मराठी)',
  gu: 'Gujarati (ગુજરાતી)'
};

function translateWithGroq(text, targetLang) {
  const apiKey = process.env.GROQ_API_KEY || '';
  const targetName = LANGUAGE_NAMES[targetLang] || targetLang;
  if (!apiKey || !targetName) return Promise.resolve(null);

  const payload = JSON.stringify({
    model: 'openai/gpt-oss-120b',
    messages: [
      {
        role: 'system',
        content: `You are a precise translator. Translate the user text into ${targetName} (${targetLang}). Preserve Markdown formatting, emojis, URLs, and Indian Standard codes (like IS 302-2-15) untouched. Output ONLY the translated text.`
      },
      { role: 'user', content: text }
    ],
    max_tokens: 1200,
    temperature: 0.2
  });

  return new Promise((resolve) => {
    const req = https.request(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        timeout: 8000,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
          'Content-Length': Buffer.byteLength(payload)
        }
      },
      (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          try {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              const parsed = JSON.parse(raw);
              const out = parsed.choices?.[0]?.message?.content?.trim();
              if (out) return resolve(out);
            }
          } catch (e) {}
          resolve(null);
        });
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.write(payload);
    req.end();
  });
}

function translateText(text, targetLang = 'en', sourceLang = 'auto') {
  if (!text || typeof text !== 'string' || !text.trim()) return Promise.resolve(text);
  if (targetLang === 'en' && (sourceLang === 'en' || !sourceLang)) return Promise.resolve(text);

  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text.trim())}`;

  const tryGoogle = new Promise((resolve) => {
    const req = https.get(url, { timeout: 6000 }, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && Array.isArray(parsed[0])) {
              const fullTranslation = parsed[0].map(item => item[0]).filter(Boolean).join('');
              if (fullTranslation && fullTranslation.trim()) {
                return resolve(fullTranslation);
              }
            }
          }
          resolve(null);
        } catch (err) {
          resolve(null);
        }
      });
    });

    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });

  return tryGoogle.then(async (googleResult) => {
    if (googleResult) return googleResult;
    const groqResult = await translateWithGroq(text, targetLang);
    return groqResult || text;
  });
}

module.exports = {
  translateText,
  LANGUAGE_NAMES
};
