// Usage : node has.js "Cléopâtre|Amundsen|Hannibal" -> lignes de la banque (question, bonne réponse) qui contiennent un des motifs
const bank = require('./bank.json');
const re = new RegExp(process.argv[2], 'i');
let n = 0;
for (const r of bank) {
  const hay = [r[1], r[2], r[6]].join(' ');
  if (re.test(hay)) { n++; console.log(`[${r[0].slice(0, 4)} L${r[7]}] ${r[1].slice(0, 90)} → ${r[2]}`); }
}
console.log(n + ' trouvée(s)');
