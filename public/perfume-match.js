// Busca "qual da FINE parece com o meu perfume?" do quiz: lista de perfumes conhecidos que a loja não vende
// e a conta de semelhança com o catálogo. Sem tela; usado pelo site e pelos testes.
// O site só baixa este arquivo quando o cliente abre o quiz.
(function (root) {
  "use strict";

  // Uma linha por perfume: Nome|Marca|F, M ou U (unissex)|família|notas|outros nomes (opcional)|código da FINE que é reconhecidamente próximo (opcional)
  var DATA = [
    // Árabes
    "Harmony Code|Fragrance World|M|Aromático couro|Bergamota, limão, anis-estrelado, flor de oliveira, guaiaco, fava-tonka, couro, tabaco|harmoni code, harmony cod",
    "Asad|Lattafa|M|Ambarado especiado|Pimenta-preta, abacaxi, tabaco, café, patchouli, íris, baunilha, âmbar, benjoim|assad|M77",
    "Khamrah|Lattafa|U|Oriental especiado gourmand|Canela, noz-moscada, bergamota, tâmara, praliné, tuberosa, baunilha, fava-tonka, benjoim, mirra|khamra, kamrah, camrah",
    "Khamrah Qahwa|Lattafa|U|Oriental especiado gourmand|Canela, cardamomo, gengibre, praliné, frutas cristalizadas, café, baunilha, fava-tonka, benjoim|khamrah cafe",
    "Yara|Lattafa|F|Floral frutado gourmand|Orquídea, heliotrópio, tangerina, frutas tropicais, baunilha, almíscar, sândalo|iara, yara rosa",
    "Yara Tous|Lattafa|F|Floral frutado|Manga, coco, maracujá, jasmim, flor de laranjeira, heliotrópio, baunilha, almíscar|yara amarelo",
    "Yara Candy|Lattafa|F|Floral frutado gourmand|Tangerina, groselha-preta, morango, gardênia, baunilha, sândalo, almíscar|",
    "Fakhar Black|Lattafa|M|Aromático fougère|Maçã, bergamota, gengibre, lavanda, sálvia, zimbro, gerânio, fava-tonka, cedro, vetiver|fakhar masculino, fakhar men, fakhar preto",
    "Fakhar Rose|Lattafa|F|Floral|Frutas, tuberosa, jasmim, rosa, peônia, ylang-ylang, baunilha, almíscar-branco, sândalo|fakhar feminino, fakhar woman",
    "Ana Abiyedh Rouge|Lattafa|U|Ambarado floral|Bergamota, pera, açafrão, jasmim, madeira ambarada, cedro, almíscar|ana abiyedh vermelho|F74",
    "Oud for Glory|Lattafa|U|Amadeirado especiado|Açafrão, noz-moscada, lavanda, oud, patchouli, almíscar|badee al oud, bade'e al oud",
    "Qaed Al Fursan|Lattafa|U|Amadeirado frutal|Abacaxi, açafrão, jasmim, cedro, âmbar, musgo-de-carvalho|qaed al fursan",
    "Eclaire Banoffi|Lattafa|F|Gourmand|Banana, caramelo, leite, baunilha, almíscar||F82",
    "Haya|Lattafa|F|Floral frutado|Champanhe, morango, tangerina, gardênia, jasmim, baunilha, âmbar, almíscar|",
    "9 PM|Afnan|M|Oriental fougère|Maçã, canela, lavanda, bergamota, flor de laranjeira, lírio-do-vale, baunilha, fava-tonka, âmbar, patchouli|9pm, nine pm|M13",
    "9 AM Dive|Afnan|U|Aromático aquático|Limão, hortelã, groselha-preta, pimenta-rosa, maçã, incenso, cedro, gengibre, sândalo, patchouli|9am dive|M84",
    "Supremacy Silver|Afnan|M|Frutal amadeirado|Abacaxi, bergamota, maçã, groselha-preta, bétula, flor de laranjeira, musgo-de-carvalho, âmbar, baunilha, almíscar||M58",
    "Turathi Blue|Afnan|M|Cítrico amadeirado|Toranja, bergamota, mandarina, âmbar, madeiras, almíscar, patchouli, gengibre|turathi azul|M86",
    "Club de Nuit Intense Man|Armaf|M|Frutal amadeirado|Abacaxi, limão, groselha-preta, maçã, bergamota, bétula, rosa, jasmim, almíscar, patchouli, baunilha|cdnim, clube de nuit, club de nuit masculino|M58",
    "Club de Nuit Woman|Armaf|F|Floral chipre|Laranja, bergamota, toranja, rosa, jasmim, gerânio, lichia, patchouli, baunilha, vetiver, almíscar|club de nuit feminino|F42",
    "Club de Nuit Sillage|Armaf|U|Cítrico aromático|Bergamota, limão, gengibre, groselha-preta, íris, rosa, jasmim, almíscar, sândalo, âmbar|",
    "Club de Nuit Urban Elixir|Armaf|M|Aromático especiado|Bergamota, pimenta, toranja, lavanda, noz-moscada, anis-estrelado, ambroxan, baunilha, cedro||M51",
    "Odyssey Mandarin Sky|Armaf|M|Gourmand cítrico|Mandarina, laranja, caramelo, sálvia, fava-tonka, vetiver, âmbar, madeiras|odyssey mandarin",
    "Hawas|Rasasi|M|Aromático aquático|Maçã, bergamota, limão, canela, notas marinhas, ameixa, cardamomo, flor de laranjeira, âmbar-cinza, almíscar, patchouli|hawas for him, hawas masculino, rawas|M55",
    "Amber Oud Gold Edition|Al Haramain|U|Frutal ambarado|Bergamota, notas verdes, melão, abacaxi, frutas, âmbar, baunilha, almíscar, madeiras|amber oud gold",
    "Barakkat Rouge 540|Fragrance World|U|Ambarado floral|Açafrão, jasmim, madeira ambarada, ambargris, cedro, resina|barakat rouge|F74",
    "Delilah|Maison Alhambra|F|Floral frutado|Lichia, ruibarbo, bergamota, rosa-turca, peônia, baunilha, cashmeran, almíscar|dellilah|F81",
    "Salvo|Maison Alhambra|M|Aromático fougère|Bergamota, pimenta, lavanda, gerânio, ambroxan, cedro, labdanum||M51",
    "Sabah Al Ward|Al Wataniah|F|Floral oriental|Amêndoa, café, tuberosa, jasmim, fava-tonka, cacau, baunilha||F49",
    "Durrat Al Aroos|Al Wataniah|F|Oriental floral|Pera, jasmim, flor de laranjeira, âmbar, baunilha, almíscar, praliné|",
    "Liquid Brun|French Avenue|M|Oriental especiado|Canela, cardamomo, flor de laranjeira, bergamota, baunilha, praliné, ambroxan, guaiaco, almíscar|",
    // Masculinos importados
    "Armani Code|Giorgio Armani|M|Aromático couro|Bergamota, limão, anis-estrelado, flor de oliveira, guaiaco, fava-tonka, couro, tabaco|black code, code masculino, armani code masculino",
    "Armani Code Parfum|Giorgio Armani|M|Aromático amadeirado|Bergamota, íris, sálvia, aldeídos, fava-tonka, cedro|code parfum",
    "Acqua di Giò|Giorgio Armani|M|Aromático aquático|Limão, bergamota, mandarina, notas marinhas, jasmim, alecrim, cedro, patchouli, almíscar|acqua de gio, aqua di gio, agua de gio|M80",
    "Acqua di Giò Profumo|Giorgio Armani|M|Aromático aquático|Notas marinhas, bergamota, alecrim, sálvia, gerânio, incenso, patchouli|gio profumo|M80",
    "Stronger With You|Emporio Armani|M|Fougère oriental|Cardamomo, pimenta-rosa, hortelã, sálvia, canela, castanha, baunilha, fava-tonka|emporio armani stronger",
    "Stronger With You Intensely|Emporio Armani|M|Fougère oriental|Pimenta-rosa, zimbro, lavanda, canela, sálvia, caramelo, baunilha, fava-tonka, âmbar, camurça|swy intensely",
    "Eros|Versace|M|Aromático fougère|Hortelã, maçã-verde, limão, fava-tonka, gerânio, ambroxan, baunilha, cedro, vetiver, musgo-de-carvalho|versace eros, eros masculino",
    "Eros Flame|Versace|M|Cítrico amadeirado especiado|Mandarina, limão, pimenta-preta, alecrim, gerânio, rosa, baunilha, fava-tonka, sândalo, cedro, patchouli|",
    "Dylan Blue|Versace|M|Aromático fougère|Notas aquáticas, toranja, bergamota, folha de figo, pimenta-preta, papiro, ambroxan, patchouli, incenso, almíscar, fava-tonka, açafrão|versace dylan blue, versace pour homme dylan blue",
    "Versace Pour Homme|Versace|M|Aromático fougère|Limão, bergamota, néroli, gerânio, sálvia, cedro, fava-tonka, almíscar, âmbar|",
    "Y Eau de Parfum|Yves Saint Laurent|M|Aromático fougère|Maçã, gengibre, bergamota, sálvia, zimbro, gerânio, cedro, fava-tonka, vetiver, olíbano|y ysl, ysl y, y edp",
    "La Nuit de L'Homme|Yves Saint Laurent|M|Oriental especiado|Cardamomo, bergamota, lavanda, cedro, vetiver, cominho|la nuit de lhomme, la nuit ysl",
    "L'Homme|Yves Saint Laurent|M|Amadeirado floral|Gengibre, bergamota, limão, pimenta, manjericão, folha de violeta, fava-tonka, cedro, vetiver|lhomme ysl",
    "MYSLF|Yves Saint Laurent|M|Amadeirado floral|Bergamota, flor de laranjeira, ambroxan, patchouli, madeiras|myself, my self",
    "Dior Homme Intense|Dior|M|Amadeirado floral|Lavanda, íris, pera, âmbar, cedro, vetiver, couro, cacau|",
    "Dior Homme|Dior|M|Amadeirado|Bergamota, pimenta-rosa, cedro, vetiver, patchouli, almíscar|",
    "Fahrenheit|Dior|M|Aromático couro|Noz-moscada, lavanda, cedro, bergamota, folha de violeta, couro, vetiver, patchouli, fava-tonka|farenheit, farenait",
    "Allure Homme|Chanel|M|Oriental amadeirado|Mandarina, gengibre, pimenta, cedro, fava-tonka, baunilha, sândalo, vetiver||M48",
    "Allure Homme Édition Blanche|Chanel|M|Cítrico oriental|Limão, bergamota, pimenta-rosa, sândalo, baunilha, fava-tonka, vetiver, almíscar|edition blanche|M48",
    "Egoiste|Chanel|M|Amadeirado oriental|Mandarina, canela, rosa, coentro, sândalo, baunilha, tabaco|",
    "Le Male Elixir|Jean Paul Gaultier|M|Fougère oriental|Lavanda, hortelã, baunilha, benjoim, mel, fava-tonka, tabaco|jpg elixir, le male elixir|M13",
    "Le Male Le Parfum|Jean Paul Gaultier|M|Oriental amadeirado|Cardamomo, lavanda, íris, baunilha, madeiras||M13",
    "Ultra Male|Jean Paul Gaultier|M|Fougère oriental|Pera, lavanda, hortelã, bergamota, canela, sálvia, baunilha, âmbar, patchouli|ultramale|M13",
    "Scandal Pour Homme|Jean Paul Gaultier|M|Oriental amadeirado|Mandarina, sálvia, caramelo, fava-tonka, vetiver|scandal masculino",
    "Le Beau|Jean Paul Gaultier|M|Amadeirado aromático|Bergamota, coco, fava-tonka|",
    "1 Million Lucky|Paco Rabanne|M|Amadeirado frutal|Ameixa, toranja, bergamota, avelã, mel, cedro, jasmim, patchouli, vetiver, musgo-de-carvalho|one million lucky",
    "1 Million Elixir|Paco Rabanne|M|Oriental amadeirado|Maçã, rosa, davana, baunilha, fava-tonka, patchouli, cedro|one million elixir|M09",
    "1 Million Royal|Paco Rabanne|M|Oriental aromático|Mandarina, cardamomo, lavanda, folha de violeta, sálvia, benjoim, patchouli, cedro|one million royal|M09",
    "Invictus Victory|Paco Rabanne|M|Oriental fougère|Limão, pimenta-rosa, lavanda, olíbano, baunilha, fava-tonka, âmbar|invictus victory elixir",
    "Invictus Legend|Paco Rabanne|M|Amadeirado aquático|Toranja, notas marinhas, louro, gerânio, guaiaco, âmbar||M43",
    "Invictus Intense|Paco Rabanne|M|Oriental amadeirado|Flor de laranjeira, pimenta-preta, louro, âmbar-cinza, notas marinhas, guaiaco, almíscar||M43",
    "Black XS|Paco Rabanne|M|Oriental amadeirado|Limão, sálvia, canela, praliné, fava-tonka, cardamomo, patchouli, âmbar|black xs masculino, xs black",
    "Bad Boy|Carolina Herrera|M|Oriental amadeirado|Pimenta, bergamota, sálvia, cedro, cacau, fava-tonka, âmbar|badboy, bad boy masculino",
    "Bad Boy Le Parfum|Carolina Herrera|M|Oriental couro|Toranja, cannabis, gerânio, couro, vetiver, patchouli|",
    "CH Men|Carolina Herrera|M|Oriental couro|Toranja, bergamota, violeta, noz-moscada, açafrão, açúcar, couro, camurça, baunilha, madeiras|ch masculino",
    "CH Men Privé|Carolina Herrera|M|Oriental couro|Uísque, toranja, lavanda, sálvia, couro, fava-tonka, benjoim|ch prive",
    "Boss Bottled|Hugo Boss|M|Amadeirado especiado|Maçã, ameixa, limão, canela, cravo, gerânio, sândalo, cedro, vetiver, baunilha|hugo boss bottled, boss botled, hugo boss",
    "Boss The Scent|Hugo Boss|M|Oriental especiado|Gengibre, lavanda, maninka, couro, cacau|the scent",
    "Hugo Man|Hugo Boss|M|Aromático verde|Maçã-verde, hortelã, lavanda, manjericão, sálvia, gerânio, abeto, cedro, patchouli|hugo",
    "Aqva Pour Homme|Bvlgari|M|Aromático aquático|Mandarina, laranja, notas marinhas, algas, âmbar, sálvia, patchouli|bvlgari aqua, bulgari aqva, aqva marine",
    "Man in Black|Bvlgari|M|Oriental floral especiado|Rum, especiarias, couro, íris, tuberosa, benjoim, fava-tonka, guaiaco|bvlgari man in black, bulgari man in black",
    "Light Blue Pour Homme|Dolce & Gabbana|M|Cítrico aromático|Mandarina, toranja, zimbro, bergamota, pimenta, alecrim, almíscar, musgo-de-carvalho, incenso|light blue masculino",
    "The One for Men|Dolce & Gabbana|M|Oriental especiado|Toranja, coentro, manjericão, cardamomo, gengibre, flor de laranjeira, tabaco, âmbar, cedro|the one masculino, the one men",
    "K|Dolce & Gabbana|M|Amadeirado aromático|Laranja-sanguínea, limão, zimbro, cidra, pimenta, lavanda, gerânio, sálvia, cedro, vetiver, patchouli|k by dolce gabbana, king dolce gabbana",
    "Polo Black|Ralph Lauren|M|Amadeirado aromático|Manga, limão, sálvia, absinto, patchouli, fava-tonka, sândalo|",
    "Polo Red|Ralph Lauren|M|Amadeirado especiado|Toranja, cranberry, limão, açafrão, lavanda, sálvia, café, madeiras, âmbar|",
    "Polo Green|Ralph Lauren|M|Aromático couro|Pinho, manjericão, artemísia, cravo, gerânio, couro, tabaco, patchouli, musgo-de-carvalho|polo verde, polo classico, ralph lauren polo",
    "Ralph's Club|Ralph Lauren|M|Amadeirado aromático|Lavanda, sálvia, flor de laranjeira, vetiver|ralphs club",
    "Spicebomb|Viktor & Rolf|M|Oriental especiado|Pimenta-rosa, bergamota, toranja, canela, açafrão, páprica, tabaco, couro, vetiver|spice bomb",
    "Spicebomb Extreme|Viktor & Rolf|M|Oriental especiado|Pimenta-preta, toranja, canela, cominho, tabaco, baunilha|",
    "Luna Rossa Carbon|Prada|M|Aromático fougère|Bergamota, pimenta, lavanda, notas metálicas, ambroxan, patchouli|prada carbon|M51",
    "Luna Rossa Ocean|Prada|M|Aromático amadeirado|Bergamota, artemísia, lavanda, íris, sálvia, vetiver, açafrão, camurça, almíscar|",
    "Luna Rossa Black|Prada|M|Ambarado amadeirado|Bergamota, angélica, patchouli, âmbar, cumarina, almíscar|",
    "L'Homme Prada|Prada|M|Amadeirado floral|Néroli, pimenta, cardamomo, íris, violeta, gerânio, cedro, patchouli, âmbar|prada lhomme, prada homme",
    "Terre d'Hermès|Hermès|M|Amadeirado especiado|Laranja, toranja, pimenta, gerânio, vetiver, cedro, patchouli, benjoim|terre dhermes, terra de hermes",
    "Gentleman|Givenchy|M|Amadeirado floral|Pera, cardamomo, íris, lavanda, gerânio, patchouli, couro, baunilha|gentleman givenchy, givenchy gentleman",
    "Montblanc Legend|Montblanc|M|Aromático fougère|Bergamota, lavanda, abacaxi, verbena, maçã, rosa, gerânio, sândalo, fava-tonka, musgo-de-carvalho|mont blanc legend",
    "Montblanc Explorer|Montblanc|M|Amadeirado aromático|Bergamota, pimenta-rosa, sálvia, vetiver, couro, patchouli, ambroxan, cacau|mont blanc explorer|M58",
    "Azzaro Pour Homme|Azzaro|M|Aromático fougère|Lavanda, limão, anis, manjericão, sálvia, cardamomo, vetiver, patchouli, couro, fava-tonka, âmbar, almíscar|azzaro",
    "The Most Wanted|Azzaro|M|Oriental especiado|Cardamomo, caramelo, baunilha, madeiras|azzaro most wanted, wanted most",
    "Azzaro Wanted|Azzaro|M|Amadeirado especiado|Limão, gengibre, lavanda, cardamomo, maçã, zimbro, fava-tonka, vetiver, âmbar|",
    "L'Eau d'Issey Pour Homme Intense|Issey Miyake|M|Amadeirado aquático|Yuzu, laranja, cardamomo, canela, lótus, incenso, papiro, âmbar|issey miyake intense|M59",
    "CK One|Calvin Klein|U|Cítrico aromático|Limão, bergamota, abacaxi, mandarina, cardamomo, papaia, jasmim, violeta, rosa, chá-verde, almíscar, cedro|ckone, calvin klein one",
    "CK Be|Calvin Klein|U|Floral amadeirado|Lavanda, hortelã, bergamota, zimbro, pêssego, magnólia, almíscar, sândalo, fava-tonka|",
    "Eternity for Men|Calvin Klein|M|Aromático fougère|Lavanda, limão, bergamota, sálvia, gerânio, manjericão, vetiver, sândalo, âmbar|eternity masculino",
    "Euphoria Men|Calvin Klein|M|Amadeirado oriental|Gengibre, pimenta, manjericão, sálvia, âmbar, patchouli, camurça|euphoria masculino",
    "Cool Water|Davidoff|M|Aromático aquático|Notas marinhas, hortelã, lavanda, coentro, alecrim, gerânio, sândalo, cedro, almíscar, tabaco|coolwater",
    "Lacoste Blanc|Lacoste|M|Amadeirado floral|Toranja, alecrim, cardamomo, tuberosa, cedro, camurça, vetiver|lacoste l1212 blanc, lacoste branco",
    "Nautica Voyage|Nautica|M|Aromático aquático|Maçã, folhas verdes, lótus, notas marinhas, almíscar, cedro, musgo, âmbar|",
    "Explorer Ultra Blue|Montblanc|M|Cítrico aquático|Bergamota, pimenta-rosa, notas marinhas, couro, patchouli|",
    "Layton|Parfums de Marly|M|Oriental floral|Maçã, lavanda, bergamota, mandarina, gerânio, jasmim, violeta, baunilha, cardamomo, sândalo, guaiaco, patchouli|marly layton",
    "Herod|Parfums de Marly|M|Oriental especiado|Canela, pimenta, tabaco, incenso, baunilha, cedro, vetiver, almíscar|",
    "Althaïr|Parfums de Marly|M|Oriental especiado|Canela, cardamomo, flor de laranjeira, bergamota, baunilha, praliné, ambroxan, guaiaco, almíscar|altair, althair",
    "Pegasus|Parfums de Marly|M|Oriental floral|Bergamota, heliotrópio, cominho, amêndoa, lavanda, jasmim, baunilha, sândalo, âmbar|",
    "Tobacco Vanille|Tom Ford|U|Oriental especiado|Tabaco, especiarias, baunilha, cacau, fava-tonka, frutas secas, madeiras|tabaco vanille",
    "Oud Wood|Tom Ford|U|Amadeirado oriental|Oud, cardamomo, pimenta, sândalo, vetiver, fava-tonka, baunilha, âmbar|",
    "Noir Extreme|Tom Ford|M|Oriental amadeirado|Cardamomo, noz-moscada, açafrão, néroli, rosa, jasmim, baunilha, âmbar, sândalo|",
    "Tuscan Leather|Tom Ford|U|Couro|Framboesa, açafrão, tomilho, olíbano, jasmim, couro, camurça, âmbar, madeiras||M76",
    "Neroli Portofino|Tom Ford|U|Cítrico aromático|Bergamota, mandarina, limão, lavanda, alecrim, néroli, flor de laranjeira, jasmim, âmbar|",
    "Green Irish Tweed|Creed|M|Aromático fougère|Limão, verbena, hortelã, íris, folha de violeta, sândalo, âmbar-cinza|",
    "Silver Mountain Water|Creed|U|Cítrico aromático|Bergamota, mandarina, chá-verde, groselha-preta, almíscar, sândalo, petitgrain|",
    "Viking|Creed|M|Aromático fougère|Bergamota, limão, pimenta-rosa, hortelã, lavanda, sândalo, patchouli, vetiver|",
    "L'Immensité|Louis Vuitton|M|Amadeirado aromático|Toranja, gengibre, bergamota, notas aquáticas, alecrim, sálvia, ambroxan, labdanum, âmbar|limmensite, l immensite",
    "Ombre Nomade|Louis Vuitton|U|Amadeirado oriental|Oud, incenso, benjoim, rosa, framboesa, açafrão, bétula, âmbar|",
    "Naxos|Xerjoff|U|Oriental fougère|Bergamota, limão, lavanda, canela, mel, tabaco, baunilha, fava-tonka|",
    "Erba Pura|Xerjoff|U|Frutal ambarado|Laranja, limão, bergamota, frutas, almíscar-branco, âmbar, baunilha|",
    "Santal 33|Le Labo|U|Amadeirado|Sândalo, cedro, cardamomo, íris, violeta, papiro, couro, âmbar|",
    "Angels' Share|By Kilian|U|Oriental gourmand|Conhaque, canela, fava-tonka, carvalho, praliné, baunilha, sândalo|angel share, angels share",
    "Toy Boy|Moschino|M|Amadeirado especiado|Pimenta-rosa, pera, noz-moscada, bergamota, rosa, cravo, vetiver, sândalo, cashmeran|",
    // Femininos importados
    "Miss Dior|Dior|F|Floral chipre|Mandarina, peônia, rosa, lírio-do-vale, íris, patchouli, baunilha, almíscar|misdior, miss dior cherie, miss dior blooming bouquet",
    "Hypnotic Poison|Dior|F|Oriental gourmand|Coco, ameixa, amêndoa, jasmim, tuberosa, rosa, baunilha, sândalo, almíscar|hipnotic poison",
    "Poison|Dior|F|Oriental floral|Ameixa, frutas vermelhas, coentro, tuberosa, incenso, mel, baunilha, âmbar, sândalo|",
    "Pure Poison|Dior|F|Floral oriental|Mandarina, laranja, jasmim, gardênia, flor de laranjeira, sândalo, cedro, âmbar, almíscar-branco|",
    "Dior Addict|Dior|F|Oriental floral|Mandarina, flor de laranjeira, jasmim, rosa, baunilha, fava-tonka, sândalo|",
    "Chanel Nº 5|Chanel|F|Floral|Aldeídos, néroli, ylang-ylang, bergamota, rosa, jasmim, íris, lírio-do-vale, sândalo, baunilha, vetiver, almíscar|chanel 5, chanel n5, chanel numero 5, channel 5",
    "Gabrielle|Chanel|F|Floral|Mandarina, toranja, groselha-preta, tuberosa, ylang-ylang, jasmim, flor de laranjeira, sândalo, almíscar|gabriele chanel, gabrielle chanel",
    "Chance Eau Tendre|Chanel|F|Floral frutal|Toranja, marmelo, jasmim, rosa, íris, almíscar-branco, âmbar, cedro|chance tendre|F85",
    "Chance Eau Fraîche|Chanel|F|Floral chipre fresco|Limão, cedro, jasmim, pimenta-rosa, patchouli, vetiver, almíscar-branco|chance fraiche|F85",
    "Coco Mademoiselle Intense|Chanel|F|Oriental amadeirado|Laranja, bergamota, limão, rosa, jasmim, patchouli, fava-tonka, baunilha, labdanum||F42",
    "Black Opium|Yves Saint Laurent|F|Oriental gourmand|Pera, pimenta-rosa, café, jasmim, flor de laranjeira, amêndoa, baunilha, patchouli, cedro|black opio, black opiun, opium black",
    "Mon Paris|Yves Saint Laurent|F|Floral chipre frutal|Morango, framboesa, pera, peônia, jasmim, flor de laranjeira, patchouli, ambroxan, almíscar-branco|",
    "Opium|Yves Saint Laurent|F|Oriental especiado|Cravo, mandarina, coentro, pimenta, mirra, rosa, jasmim, sândalo, âmbar, baunilha, incenso|",
    "Hypnôse|Lancôme|F|Oriental amadeirado|Maracujá, jasmim, gardênia, baunilha, vetiver|hipnose, hypnose",
    "Trésor|Lancôme|F|Floral oriental|Pêssego, damasco, rosa, lilás, lírio-do-vale, sândalo, baunilha, âmbar, almíscar|tresor",
    "Miracle|Lancôme|F|Floral especiado|Lichia, frésia, gengibre, pimenta, magnólia, jasmim, âmbar, almíscar|",
    "La Vie Est Belle L'Éclat|Lancôme|F|Floral oriental|Bergamota, mandarina, flor de laranjeira, jasmim, baunilha, sândalo, patchouli|la vie est belle eclat|F44",
    "Olympéa|Paco Rabanne|F|Oriental floral|Mandarina-verde, jasmim, gengibre, baunilha, sal, âmbar-cinza, sândalo|olimpea, olympia, olimpia",
    "Lady Million|Paco Rabanne|F|Floral frutal amadeirado|Framboesa, néroli, laranja, jasmim, gardênia, flor de laranjeira, mel, patchouli, âmbar|ledi million, lady milion",
    "Lady Million Privé|Paco Rabanne|F|Oriental amadeirado|Flor de laranjeira, framboesa, mel, cacau, baunilha, patchouli|",
    "Ultraviolet|Paco Rabanne|F|Oriental floral|Pimenta, coentro, damasco, amêndoa, violeta, osmanthus, baunilha, âmbar, patchouli|ultra violet",
    "Black XS For Her|Paco Rabanne|F|Oriental floral|Cranberry, pimenta-rosa, rosa, cacau, violeta, baunilha, patchouli|black xs feminino",
    "Good Girl Blush|Carolina Herrera|F|Floral oriental|Bergamota, amêndoa, peônia, ylang-ylang, rosa, baunilha, fava-tonka||F49",
    "Good Girl Suprême|Carolina Herrera|F|Oriental floral|Frutas vermelhas, jasmim, tuberosa, fava-tonka, vetiver|good girl supreme|F57",
    "Very Good Girl|Carolina Herrera|F|Floral frutal|Groselha-vermelha, lichia, rosa, vetiver, baunilha||F57",
    "212 NYC|Carolina Herrera|F|Floral|Flor de laranjeira, bergamota, mandarina, gardênia, jasmim, rosa, lírio-do-vale, almíscar, sândalo|212 feminino, 212 women",
    "212 VIP|Carolina Herrera|F|Oriental gourmand|Maracujá, rum, gardênia, almíscar, baunilha, fava-tonka|212 vip feminino, 212 vip women",
    "212 Heroes|Carolina Herrera|M|Frutal amadeirado|Pera, gengibre, cannabis, gerânio, sálvia, couro, almíscar|heroes, 212 heroes masculino",
    "212 Heroes For Her|Carolina Herrera|F|Floral frutal|Pêssego, framboesa, goiaba, rosa, almíscar, baunilha|212 heroes feminino",
    "CH|Carolina Herrera|F|Oriental floral|Bergamota, toranja, limão, rosa, jasmim, flor de laranjeira, praliné, canela, couro, âmbar, baunilha|ch feminino, ch carolina herrera",
    "Carolina Herrera|Carolina Herrera|F|Floral|Damasco, flor de laranjeira, tuberosa, jasmim, gardênia, sândalo, âmbar, almíscar, musgo-de-carvalho|carolina herrera classico",
    "Flowerbomb|Viktor & Rolf|F|Floral oriental|Bergamota, chá, jasmim, orquídea, rosa, frésia, patchouli, baunilha, almíscar|flower bomb",
    "Bonbon|Viktor & Rolf|F|Gourmand|Mandarina, pêssego, caramelo, jasmim, flor de laranjeira, sândalo, âmbar, guaiaco|",
    "My Way|Giorgio Armani|F|Floral|Bergamota, flor de laranjeira, tuberosa, jasmim, cedro, baunilha, almíscar-branco|myway, armani my way",
    "Armani Code Femme|Giorgio Armani|F|Floral oriental|Laranja, flor de laranjeira, jasmim, gengibre, mel, baunilha, patchouli|armani code feminino, code feminino",
    "Sì Passione|Giorgio Armani|F|Floral frutal|Pera, groselha-preta, pimenta-rosa, rosa, jasmim, heliotrópio, baunilha, cedro|si passione|F50",
    "Acqua di Gio Feminino|Giorgio Armani|F|Floral aquático|Pêssego, melão, violeta, notas marinhas, jasmim, frésia, lírio-do-vale, cedro, almíscar|acqua di gio pour femme, acqua di gio for women",
    "Prada Candy|Prada|F|Oriental gourmand|Caramelo, almíscar, benjoim, baunilha|candy",
    "Infusion d'Iris|Prada|F|Floral amadeirado|Mandarina, flor de laranjeira, íris, incenso, benjoim, cedro, vetiver|",
    "Crystal Noir|Versace|F|Oriental floral|Pimenta, gengibre, cardamomo, coco, gardênia, flor de laranjeira, peônia, âmbar, sândalo, almíscar|cristal noir",
    "Bright Crystal|Versace|F|Floral frutal|Romã, yuzu, peônia, magnólia, lótus, âmbar, almíscar, mogno|bright cristal, versace bright",
    "Eros Pour Femme|Versace|F|Floral amadeirado|Limão, bergamota, romã, jasmim, peônia, almíscar, sândalo, ambroxan|eros feminino",
    "Dylan Purple|Versace|F|Floral frutal|Laranja, bergamota, pera, frésia, almíscar, cedro, ambroxan|",
    "The One|Dolce & Gabbana|F|Oriental floral|Pêssego, lichia, mandarina, bergamota, lírio, jasmim, ameixa, baunilha, âmbar, almíscar|the one feminino",
    "L'Impératrice|Dolce & Gabbana|F|Floral frutal|Melancia, kiwi, ruibarbo, pimenta-rosa, jasmim, almíscar, sândalo|imperatrice, limperatrice, dolce gabbana 3",
    "Devotion|Dolce & Gabbana|F|Gourmand floral|Limão, rum, flor de laranjeira, panetone, baunilha|",
    "Q|Dolce & Gabbana|F|Floral frutal|Laranja-sanguínea, limão, jasmim, cereja, heliotrópio, cedro, almíscar|q dolce gabbana, queen dolce gabbana",
    "Euphoria|Calvin Klein|F|Oriental floral|Romã, caqui, orquídea, lótus, âmbar, almíscar, violeta, mogno|euphoria feminino, euforia",
    "Eternity|Calvin Klein|F|Floral|Frésia, mandarina, lírio, cravo, rosa, violeta, sândalo, almíscar, âmbar|eternity feminino",
    "Alien|Mugler|F|Floral amadeirado|Jasmim, cashmeran, âmbar|mugler alien, thierry mugler alien",
    "Womanity|Mugler|F|Frutal|Figo, caviar, folha de figo, madeira de figueira|",
    "Amor Amor|Cacharel|F|Floral frutal|Laranja, mandarina, cassis, damasco, rosa, lírio-do-vale, jasmim, baunilha, fava-tonka, almíscar, âmbar|amoramor",
    "Anaïs Anaïs|Cacharel|F|Floral|Flor de laranjeira, jacinto, lírio, madressilva, rosa, jasmim, cedro, sândalo, almíscar|anais anais",
    "Nina|Nina Ricci|F|Floral frutal|Limão, maçã, praliné, baunilha, peônia, almíscar, cedro|nina ricci, nina maca",
    "L'Interdit|Givenchy|F|Floral amadeirado|Pera, bergamota, flor de laranjeira, tuberosa, jasmim, patchouli, vetiver, ambroxan|interdit, linterdit",
    "Irresistible|Givenchy|F|Floral frutal|Pera, ambreta, rosa, íris, cedro, almíscar|irresistible givenchy, very irresistible",
    "Ange ou Démon|Givenchy|F|Oriental floral|Mandarina, açafrão, tomilho, lírio, orquídea, ylang-ylang, baunilha, fava-tonka|ange ou demon",
    "Bloom|Gucci|F|Floral|Jasmim, tuberosa, madressilva|gucci bloom",
    "Gucci Guilty|Gucci|F|Oriental floral|Mandarina, pimenta-rosa, lilás, pêssego, gerânio, patchouli, âmbar|guilty",
    "Gucci Flora Gorgeous Gardenia|Gucci|F|Floral frutal|Pera, frutas vermelhas, mandarina, gardênia, jasmim, plumeria, patchouli, açúcar|gucci flora, flora gardenia, flora gucci",
    "Gucci Rush|Gucci|F|Chipre floral|Gardênia, frésia, jasmim, rosa, coentro, baunilha, patchouli, vetiver|",
    "Burberry Her|Burberry|F|Floral frutal gourmand|Morango, framboesa, amora, cassis, jasmim, violeta, almíscar, baunilha, cashmeran, âmbar|her burberry",
    "Burberry Goddess|Burberry|F|Aromático oriental|Lavanda, baunilha, cacau, gengibre|goddess|F69",
    "Libre Intense|Yves Saint Laurent|F|Oriental fougère|Lavanda, mandarina, flor de laranjeira, jasmim, orquídea, baunilha, fava-tonka, âmbar||F69",
    "Tommy Girl|Tommy Hilfiger|F|Floral|Groselha-preta, tangerina, maçã, madressilva, limão, rosa, jasmim, magnólia, sândalo, cedro|",
    "Daisy|Marc Jacobs|F|Floral|Morango, toranja, violeta, jasmim, gardênia, almíscar, baunilha, madeiras|",
    "Perfect|Marc Jacobs|F|Floral|Ruibarbo, narciso, leite de amêndoa, cedro, cashmeran|",
    "Narciso Rodriguez For Her|Narciso Rodriguez|F|Floral amadeirado almiscarado|Flor de laranjeira, osmanthus, bergamota, rosa, almíscar, âmbar, patchouli, vetiver|for her, narciso rodriguez",
    "Lost Cherry|Tom Ford|U|Oriental floral|Cereja, amêndoa, licor, rosa, jasmim, fava-tonka, baunilha, canela, sândalo|",
    "Black Orchid|Tom Ford|U|Oriental floral|Trufa, gardênia, groselha-preta, ylang-ylang, orquídea, frutas, chocolate, patchouli, incenso, baunilha, sândalo|orquidea negra",
    "Bitter Peach|Tom Ford|U|Oriental frutal|Pêssego, laranja-sanguínea, cardamomo, rum, conhaque, jasmim, patchouli, baunilha, sândalo|",
    "Cloud|Ariana Grande|F|Gourmand floral|Lavanda, pera, bergamota, coco, praliné, orquídea, almíscar, madeiras|ariana grande cloud",
    "Cassili|Parfums de Marly|F|Floral frutal|Groselha-vermelha, ameixa, rosa, plumeria, mimosa, baunilha, sândalo, fava-tonka|",
    "Valaya|Parfums de Marly|F|Floral|Bergamota, pêssego-branco, mandarina, flor de laranjeira, almíscar, baunilha, ambroxan, vetiver|",
    "Bianco Latte|Giardini di Toscana|U|Gourmand|Caramelo, mel, cumarina, baunilha, leite, almíscar-branco||F82",
    "Donna Born in Roma|Valentino|F|Floral oriental|Groselha-preta, pimenta-rosa, bergamota, jasmim, baunilha, cashmeran, guaiaco|born in roma feminino, valentino donna",
    "Uomo Born in Roma|Valentino|M|Amadeirado aromático|Violeta, sal, sálvia, gengibre, vetiver, madeiras|born in roma masculino, valentino uomo",
    "Omnia Crystalline|Bvlgari|F|Floral aquático|Bambu, pera, lótus, almíscar, guaiaco, musgo|omnia cristalline, bvlgari omnia, bulgari omnia",
    "Omnia Amethyste|Bvlgari|F|Floral|Toranja, íris, rosa, heliotrópio, madeiras|omnia ametista",
    "Bombshell|Victoria's Secret|F|Floral frutal|Maracujá, toranja, abacaxi, tangerina, peônia, orquídea, jasmim, almíscar, musgo-de-carvalho|victoria secret bombshell",
    "Pink Sugar|Aquolina|F|Gourmand|Framboesa, laranja, algodão-doce, morango, alcaçuz, caramelo, baunilha, fava-tonka, almíscar|",
    "Midnight Fantasy|Britney Spears|F|Floral frutal|Ameixa, cereja, framboesa, orquídea, frésia, âmbar, almíscar, baunilha||F36",
    "Can Can|Paris Hilton|F|Floral frutal|Cassis, nectarina, clementina, flor de laranjeira, orquídea, almíscar, âmbar, madeiras|",
    "Cheirosa 62|Sol de Janeiro|F|Gourmand|Pistache, amêndoa, jasmim, baunilha, caramelo, sândalo|sol de janeiro 62, brazilian crush",
    // Nacionais
    "Malbec|O Boticário|M|Amadeirado|Uva, ameixa, frutas, lavanda, cardamomo, violeta, carvalho, sândalo, patchouli, âmbar, baunilha|malbec tradicional",
    "Egeo Dolce|O Boticário|F|Oriental gourmand|Algodão-doce, caramelo, frutas, jasmim, baunilha, fava-tonka, almíscar|egeo|F22",
    "Lily|O Boticário|F|Floral|Lírio, jasmim, rosa, tuberosa, especiarias, patchouli, sândalo, almíscar|lily essence, lily boticario",
    "Floratta Blue|O Boticário|F|Floral|Bergamota, frutas, muguet, rosa, frésia, almíscar, sândalo|floratta, floratta in blue",
    "Coffee Man|O Boticário|M|Oriental amadeirado|Café, cardamomo, lavanda, especiarias, fava-tonka, baunilha, madeiras|coffee masculino",
    "Coffee Woman|O Boticário|F|Oriental gourmand|Café, bergamota, orquídea, jasmim, baunilha, caramelo, patchouli|coffee feminino",
    "Zaad|O Boticário|M|Amadeirado especiado|Cítricos, cardamomo, pimenta, couro, cedro, patchouli, madeiras|",
    "Quasar|O Boticário|M|Aromático fougère|Limão, bergamota, lavanda, maçã, gerânio, cedro, musgo-de-carvalho, almíscar|",
    "Kaiak|Natura|M|Aromático aquático|Bergamota, limão, hortelã, notas marinhas, lavanda, gerânio, cedro, almíscar, âmbar|caiaque, kaiak masculino, kaiake",
    "Kaiak Feminino|Natura|F|Floral aquático|Mandarina, bergamota, notas marinhas, jasmim, frésia, muguet, almíscar, cedro|",
    "Essencial|Natura|M|Amadeirado|Bergamota, cardamomo, lavanda, noz-moscada, copaíba, cedro, sândalo, patchouli, âmbar|essencial masculino, essencial natura",
    "Essencial Feminino|Natura|F|Floral amadeirado|Bergamota, frutas, jasmim, rosa, violeta, patchouli, sândalo, âmbar, almíscar|",
    "Ilía|Natura|F|Floral oriental|Bergamota, frutas, jasmim, tuberosa, flor de laranjeira, baunilha, sândalo, almíscar|ilia",
    "Luna|Natura|F|Chipre floral|Mandarina, bergamota, jasmim, rosa, patchouli, musgo, almíscar|luna natura",
    "Humor|Natura|F|Floral frutal|Frutas vermelhas, maçã, jasmim, rosa, baunilha, almíscar, madeiras|humor 1",
    "La Piel|Eudora|F|Oriental floral|Frutas, jasmim, flor de laranjeira, camurça, baunilha, âmbar, patchouli|"
  ];

  // Outros nomes pelos quais os clientes procuram perfumes que a loja já tem.
  var OWNED = {
    M02: "dolce gabbana pour homme, dolce masculino", M03: "212 masculino, 212 men", M06: "212 vip masculino",
    M09: "1 million, 1million, um milhao, onemillion, milion", M13: "le male, jean paul, jean paul gaultier, jpg le male, gautier",
    M48: "allure homme sport", M51: "savage, sauvage dior, sovage, salvage", M55: "invictus acqua", M58: "aventus, creed aventus",
    M59: "l'eau d'issey, leau dissey, isse miyake", M76: "ombre leather, ombre lether", M77: "savage elixir",
    M80: "acqua di gio profondo, aqua di gio profondo", M84: "bleu chanel, blue de chanel, blu de chanel, blue chanel, bleu",
    F35: "jadore, j adore", F42: "coco chanel, coco mademoisele, coco madmoiselle", F44: "la vida e bela, la vie e belle, lavie est belle, la vie est bele",
    F49: "goodgirl, good girl carolina herrera, gud girl", F50: "si armani, giorgio armani si", F54: "chloe", F56: "idole",
    F62: "acqua di joia", F63: "la nuit tresor, tresor la nuit", F64: "212 vip rose, 212 rose", F66: "light blue feminino, dolce gabbana light blue",
    F74: "baccarat rouge, baccarat rouge 540, br540, bacarat", F78: "paradoxe, paradox", F87: "athenais, atenais"
  };

  // Notas que faltam na ficha de alguns perfumes do catálogo (lá diz só "especiarias" ou "madeiras").
  var EXTRA = {
    M01: "canela, cardamomo", M02: "sálvia, tabaco, cedro", M03: "notas verdes, gengibre", M19: "ameixa, canela, cardamomo, baunilha",
    M52: "flor de laranjeira, lavanda, cardamomo, fava-tonka", M68: "maçã, patchouli, vetiver", M70: "lavanda, canela, tabaco, couro, guaiaco",
    M71: "flor de laranjeira, lavanda, cardamomo, fava-tonka", F72: "incenso", F75: "fava-tonka"
  };

  // Lados do cheiro: cada nota ou família puxa um ou mais.
  var ACCORDS = [
    /bergamota|limão|toranja|mandarina|tangerina|\blaranja(?!eira)|yuzu|cidra|cítric|verbena|clementina|petitgrain|n[eé]roli/,
    /marinh|aquátic|melão|pepino|\bsal\b|algas|lótus|bambu/,
    /lavanda|alecrim|sálvia|manjericão|hortelã|gerânio|artemísia|zimbro|cipreste|folhas? de violeta|aromátic|foug[eè]re|verdes?\b|chá|pinho|louro/,
    /\banis|absinto|alcaçuz/,
    /canela|cardamomo|pimenta|noz-moscada|\bcravo|gengibre|açafrão|especiad|especiarias|coentro|cominho/,
    /baunilha|fava-tonka|benjoim|cumarina|oriental/,
    /caramelo|praliné|\bmel\b|chocolate|cacau|algodão-doce|açúcar|leite|café|gourmand|cupcake|amêndoa|coco|rum\b|conhaque|licor|tâmara/,
    /frut|maçã|pera\b|pêssego|ameixa|abacaxi|framboesa|morango|lichia|cassis|groselha|manga|cereja|ruibarbo|romã|pitaya|kiwi|marmelo|damasco|maracujá/,
    /jasmim|flor de laranjeira|tuberosa|gardênia|ylang|magnólia|flores|plumeria|heliotrópio|mimosa/,
    /\brosa(?!d)|rosa-|peônia|frésia|lírio|violeta|orquídea|muguet|\bfloral/,
    /íris/,
    /cedro|sândalo|vetiver|guaiaco|madeira|amadeirad|cashmeran|bétula|carvalho|papiro|mogno/,
    /couro|camurça/,
    /tabaco/,
    /\boud\b|incenso|olíbano|mirra|resina|labdanum/,
    /âmbar|ambroxan|ambarad|ambargris/,
    /patchouli|musgo|chipre/,
    /almíscar|almiscarad/
  ];
  // Lados que definem um perfume pesam mais; almíscar, madeira e cítrico quase todos têm.
  var WEIGHT = [0.7, 1.4, 1.1, 1.4, 1, 1, 1.2, 0.9, 0.9, 0.9, 1.1, 0.7, 1.5, 1.4, 1.2, 0.8, 0.9, 0.3];

  function norm(s) {
    return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " ").replace(/['’`´.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }
  function parts(s) { return String(s || "").toLowerCase().split(/,\s*|\s+e\s+/).map(function (x) { return x.trim(); }).filter(Boolean); }

  var LIB = DATA.map(function (line) {
    var p = line.split("|");
    return { name: p[0], brand: p[1], gender: p[2], family: p[3], notes: parts(p[4]), near: p[6] || "", names: [p[0]].concat((p[5] || "").split(",")).map(norm).filter(Boolean) };
  });

  // Ficha de um perfume do catálogo no mesmo formato.
  function ofCatalog(code, notesOf) {
    var n = notesOf(code);
    return n && { family: n.family, notes: parts([n.top, n.heart, n.base, EXTRA[code] || ""].join(", ")) };
  }
  function vector(p) {
    var fam = p.family.toLowerCase();
    return ACCORDS.map(function (re, i) {
      var hits = p.notes.filter(function (x) { return re.test(x.replace("pimenta-rosa", "pimenta").replace("noz-moscada", "canela")); }).length;
      return (Math.sqrt(hits) + (re.test(fam) ? 1 : 0)) * WEIGHT[i];
    });
  }
  function cosine(a, b) {
    var ab = 0, aa = 0, bb = 0;
    a.forEach(function (x, i) { ab += x * b[i]; aa += x * x; bb += b[i] * b[i]; });
    return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
  }
  // Notas em comum, ignorando as que quase todo perfume tem.
  var COMMON = /^(almíscar|almíscar-branco|bergamota|madeiras|especiarias|frutas|cítricos)$/;
  function shared(a, b) {
    return a.notes.filter(function (x, i) { return a.notes.indexOf(x) === i && !COMMON.test(x) && b.notes.indexOf(x) >= 0; });
  }
  function join(arr) { return arr.length < 2 ? arr.join("") : arr.slice(0, -1).join(", ") + " e " + arr[arr.length - 1]; }

  /** Perfumes do catálogo do mais parecido ao menos parecido: [{ item, score (0 a 1), pct, why }]. */
  function similar(ref, items, notesOf) {
    var rv = vector(ref);
    return items.map(function (item) {
      var g = item[0].charAt(0);
      if ((ref.gender === "F" || ref.gender === "M") && ref.gender !== g) return null;
      var p = ofCatalog(item[0], notesOf);
      if (!p) return null;
      var same = shared(ref, p), min = Math.max(3, Math.min(ref.notes.length, p.notes.length));
      var score = 0.7 * cosine(rv, vector(p)) + 0.3 * Math.min(1, same.length / min);
      if (ref.near === item[0]) score = Math.max(score, 0.9) + 0.1;
      var why = [];
      if (same.length) why.push("Em comum: " + join(same.slice(0, 4)));
      why.push("Família: " + p.family.toLowerCase());
      return { item: item, score: Math.min(1, score), pct: Math.max(60, Math.min(96, Math.round(52 + 45 * Math.min(1, score)))), why: why };
    }).filter(Boolean).sort(function (a, b) { return b.score - a.score || (a.item[0] < b.item[0] ? -1 : 1); });
  }

  // Quão bem um nome bate com o que foi digitado (0 = não bate). Aceita a marca junto e pequenos erros de digitação.
  function hit(q, name, brand) {
    if (name === q) return 100;
    var full = name + " " + brand;
    if (full === q || brand + " " + name === q) return 95;
    if (name.indexOf(q) === 0) return 80 - Math.min(20, name.length - q.length);
    var words = q.split(" ");
    if (words.every(function (w) { return (" " + full).indexOf(" " + w) >= 0; }) && words.some(function (w) { return (" " + name).indexOf(" " + w) >= 0; })) return 50;
    if (q.length >= 5 && near(q, name)) return 40;
    return 0;
  }
  // Uma troca, falta ou sobra de letra (duas em nomes longos).
  function near(a, b) {
    var max = a.length >= 9 ? 2 : 1;
    if (Math.abs(a.length - b.length) > max) return false;
    var prev = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      var cur = [i];
      for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length] <= max;
  }

  /** Procura o nome no catálogo e na lista: [{ code, item } ou { ref }], do melhor para o pior. */
  function search(query, items, limit) {
    var q = norm(query);
    if (q.length < 2) return [];
    var out = [];
    items.forEach(function (item) {
      var names = [norm(item[1])].concat((OWNED[item[0]] || "").split(",").map(norm)).filter(Boolean), b = norm(item[3]);
      var s = Math.max.apply(null, names.map(function (n) { return hit(q, n, b); }));
      if (norm(item[0]) === q) s = 100;
      if (s) out.push({ score: s + 1, code: item[0], item: item }); // empate: primeiro o que a loja tem
    });
    LIB.forEach(function (ref) {
      var s = Math.max.apply(null, ref.names.map(function (n) { return hit(q, n, norm(ref.brand)); }));
      if (s) out.push({ score: s, ref: ref });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, limit || 6);
  }

  root.PerfumeMatch = { search: search, similar: similar, ofCatalog: ofCatalog, norm: norm, list: LIB };
})(globalThis);
