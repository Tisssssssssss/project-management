const { randomBytes, randomInt, timingSafeEqual } = require('node:crypto');

const glyphs = [
  '01110100011000110001100011000101110', '00100011000010000100001000010001110',
  '01110100010000100010001000100011111', '11110000010000101110000010000111110',
  '00010001100101010010111110001000010', '11111100001000011110000010000111110',
  '01110100001000011110100011000101110', '11111000010001000100010000100001000',
  '01110100011000101110100011000101110', '01110100011000101111000010000101110',
];

function render(code) {
  const digits = [...code].map((digit, index) => {
    const ink = [...glyphs[Number(digit)]].map((dot, pixel) => {
      const x = pixel % 5 * 3, y = Math.floor(pixel / 5) * 3;
      return dot === '1' ? `M${x} ${y}h3v3h-3z` : '';
    }).join('');
    return `<path d="${ink}" transform="translate(${12 + index * 23} 9) rotate(${randomInt(-8, 9)} 7 10)"/>`;
  }).join('');
  const dots = Array.from({length: 18}, () =>
    `<circle cx="${randomInt(4,109)}" cy="${randomInt(4,35)}" r="0.7"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="112" height="38" viewBox="0 0 112 38"><rect width="112" height="38" rx="7" fill="#eef3fa"/><g fill="#a3b7d1">${dots}</g><g fill="#244679">${digits}</g></svg>`;
}

function accountCaptcha() {
  const entries = new Map();
  return {
    issue(purpose) {
      if (!['login', 'register'].includes(purpose)) throw Error('校验码用途无效');
      const now = Date.now();
      for (const [id, value] of entries) if (value.expires <= now) entries.delete(id);
      if (entries.size >= 40) entries.delete(entries.keys().next().value);
      const id = randomBytes(18).toString('hex');
      const code = String(randomInt(0, 10000)).padStart(4, '0');
      entries.set(id, { purpose, code, expires: now + 5 * 60000 });
      return { id, image: 'data:image/svg+xml;base64,' + Buffer.from(render(code)).toString('base64') };
    },
    consume(purpose, id, answer) {
      const entry = entries.get(id);
      entries.delete(id);
      if (!entry || entry.expires <= Date.now() || entry.purpose !== purpose ||
          typeof answer !== 'string' || !/^\d{4}$/.test(answer) ||
          !timingSafeEqual(Buffer.from(entry.code), Buffer.from(answer))) {
        throw Error('随机校验码错误或已失效，请重试。');
      }
    },
  };
}
module.exports = { accountCaptcha, glyphs };
