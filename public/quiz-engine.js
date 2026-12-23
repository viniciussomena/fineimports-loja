// Quiz "Descubra seu perfume": regras de pontuação (sem tela). Usado pelo site e pelos testes.
// Cada perfume é [código, nome, ...]; as notas vêm de perfume-notes.js.
(function (root) {
  "use strict";

  // Palavras que indicam cada estilo de cheiro (procuradas na família e nas notas).
  var STYLE = {
    doce: /baunilha|caramel|chocolate|pralin|\bmel\b|algod|tonka|cupcake|cacau|amêndoa|açúcar|leite|gourmand|oriental/i,
    fresco: /fresc|cítric|citric|aquát|marinh|bergamota|limão|toranja|hortelã|verde|mandarina|\bchá|yuzu|cidra|pepino|gengibre/i,
    floral: /floral|rosa|jasmim|\bflor|lírio|tuberosa|peônia|orquídea|gardênia|íris|magnólia|frésia|néroli|neroli|ylang|mimosa|plumeria/i,
    frutal: /frut|pera\b|lichia|maçã|framboesa|cassis|groselha|abacaxi|manga|pitaya|melão|kiwi|marmelo|ruibarbo|cereja/i,
    intenso: /amadeirad|couro|patchouli|âmbar|ambarad|incenso|olíbano|sândalo|vetiver|cedro|oud|especiad|canela|cardamomo|tabaco|musgo|resina/i
  };
  // Perfumes que a loja já separa como "Doces" e "Frescos" (mesma lista do filtro do catálogo).
  var PROFILE = { doce: "Doces", fresco: "Frescos" };
  var INTENSITY = {
    suave: { family: /fresc|cítric|aquát|transparente|^floral$|floral frut|frutal|aromático$/i, notes: /almíscar|madeiras claras|madeiras suaves|notas marinhas|chá/i },
    marcante: { family: /oriental|ambarad|âmbar|couro|especiad|gourmand|fougère/i, notes: /baunilha|âmbar|couro|oud|patchouli|incenso|olíbano|fava-tonka|tabaco|resina|caramel/i }
  };
  var OCCASION = {
    dia: { ideal: /\bdia\b|trabalho/i },
    noite: { ideal: /noite|encontro|festa|balada|especia/i },
    frio: { ideal: /frio/i, family: /oriental|âmbar|ambarad|couro|gourmand|especiad/i },
    calor: { ideal: /verão|calor|praia|academia/i, family: /fresc|cítric|aquát/i }
  };

  var LABEL = {
    g: { F: "feminino", M: "masculino", PF: "presente para ela", PM: "presente para ele", A: "todos" },
    s: { doce: "doce", fresco: "fresco", floral: "floral", frutal: "frutado", intenso: "amadeirado" },
    i: { suave: "suave", equilibrado: "equilibrado", marcante: "marcante" },
    o: { dia: "para o dia a dia", noite: "para a noite", frio: "para dias frios", calor: "para o calor" }
  };

  var COMMON = /^(almíscar|almíscar-branco|bergamota|madeiras|âmbar|jasmim|rosa|baunilha|cedro|sândalo|especiarias)$/;

  function list(v) { return Array.isArray(v) ? v : v ? [v] : []; }

  // Separa "Baunilha, caramelo e patchouli" em notas soltas.
  function splitNotes(n) {
    return [n.top, n.heart, n.base].join(", ").split(/,\s*|\s+e\s+/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function lower(s) { return String(s).toLowerCase(); }

  // Quem pode aparecer no resultado.
  function pool(items, gender) {
    if (gender === "F" || gender === "PF") return items.filter(function (i) { return i[0].charAt(0) === "F"; });
    if (gender === "M" || gender === "PM") return items.filter(function (i) { return i[0].charAt(0) === "M"; });
    return items.slice();
  }

  // Pontos que uma resposta completa pode render, para mostrar a "% de combinação".
  function maxScore(a) {
    return list(a.s).length * 11 + (a.i && a.i !== "equilibrado" ? 4 : 0) + (OCCASION[a.o] ? 4 : 0) + (a.ref || a.refx ? 8 : 0);
  }

  function score(item, a, notesOf, profileMatch) {
    var n = notesOf(item[0]);
    if (!n) return null;
    var notes = splitNotes(n), sc = 0, why = [], hits = [];
    list(a.s).forEach(function (s) {
      var re = STYLE[s];
      if (!re) return;
      var pts = 0;
      if (re.test(n.family)) pts += 4;
      var m = notes.filter(function (x) { return re.test(x); });
      pts += Math.min(4, m.length);
      if (PROFILE[s] && profileMatch && profileMatch(item, PROFILE[s])) pts += 3;
      sc += pts;
      m.forEach(function (x) { if (hits.indexOf(lower(x)) < 0) hits.push(lower(x)); });
    });
    if (hits.length) why.push("Com " + join(hits.slice(0, 3)));
    var I = INTENSITY[a.i];
    if (I) {
      var ip = (I.family.test(n.family) ? 2 : 0) + Math.min(2, notes.filter(function (x) { return I.notes.test(x); }).length);
      sc += ip;
      if (ip >= 2) why.push(a.i === "suave" ? "Perfil leve e elegante" : "Presença marcante, deixa rastro");
    }
    var O = OCCASION[a.o];
    if (O) {
      var op = (O.ideal.test(n.ideal) ? 3 : 0) + (O.family && O.family.test(n.family) ? 1 : 0);
      sc += op;
      if (op >= 3) why.push("Ideal para " + lower(n.ideal));
    }
    return { item: item, score: sc, why: why, notes: notes };
  }

  // Parecido com o perfume que a pessoa já ama: notas e família em comum.
  function similarity(n1, n2) {
    var a = splitNotes(n1).map(lower), b = splitNotes(n2).map(lower), same = 0;
    // Notas muito comuns (almíscar, bergamota...) contam menos: quase todo perfume tem.
    a.forEach(function (x) { if (b.indexOf(x) >= 0) same += COMMON.test(x) ? 0.5 : 1; });
    var fa = lower(n1.family).split(/\s+/), fb = lower(n2.family).split(/\s+/), fam = 0;
    fa.forEach(function (x) { if (x.length > 3 && fb.indexOf(x) >= 0) fam++; });
    return Math.min(8, Math.round(same * 2 + fam * 2));
  }

  function join(arr) {
    if (arr.length < 2) return arr.join("");
    return arr.slice(0, -1).join(", ") + " e " + arr[arr.length - 1];
  }

  // Devolve os perfumes do melhor para o pior: [{ item, score, pct, why }].
  function rank(items, a, notesOf, profileMatch) {
    var ref = a.ref && notesOf(a.ref), refItem = a.ref && items.filter(function (i) { return i[0] === a.ref; })[0];
    // Perfume que a loja não vende (a.refx, vindo da busca): a semelhança vem de perfume-match.js.
    var ext = {};
    if (!ref && a.refx && root.PerfumeMatch) root.PerfumeMatch.similar(a.refx, items, notesOf).forEach(function (s) { ext[s.item[0]] = s.score; });
    var max = maxScore(a) || 1;
    var out = pool(items, a.g).filter(function (i) { return i[0] !== a.ref; }).map(function (i) {
      var r = score(i, a, notesOf, profileMatch);
      if (!r) return null;
      if (ref) {
        var sim = similarity(ref, notesOf(i[0]));
        r.score += sim;
        if (sim >= 5 && refItem) r.why.unshift("Parecido com " + refItem[1]);
      } else if (ext[i[0]]) {
        r.score += Math.round(8 * ext[i[0]]);
        if (ext[i[0]] >= 0.65) r.why.unshift("Parecido com " + a.refx.name);
      }
      return r;
    }).filter(function (r) { return r && r.score > 0; });
    out.sort(function (x, y) { return y.score - x.score || (x.item[0] < y.item[0] ? -1 : 1); });
    out.forEach(function (r) { r.pct = Math.max(60, Math.min(98, Math.round(55 + 45 * r.score / max))); delete r.notes; });
    return out;
  }

  // "Doce e floral, marcante, para a noite"
  function summary(a) {
    var parts = [];
    var s = list(a.s).map(function (x) { return LABEL.s[x]; }).filter(Boolean);
    if (s.length) parts.push(join(s));
    if (a.i && a.i !== "equilibrado") parts.push(LABEL.i[a.i]);
    if (LABEL.o[a.o]) parts.push(LABEL.o[a.o]);
    var t = parts.join(", ");
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
  }

  root.QuizEngine = { rank: rank, summary: summary, pool: pool, label: LABEL, gift: function (a) { return a.g === "PF" || a.g === "PM"; } };
})(globalThis);
