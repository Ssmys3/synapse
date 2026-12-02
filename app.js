// app.js — Synapse Infinite Multimodal MindMap Engine

// 1. Vis.js DataSets
const nodes = new vis.DataSet([]);
const edges = new vis.DataSet([]);
const expandedNodes = new Set();
const loadingNodes = new Set();
let nodeCounter = 0;

function makeConceptId(word) {
  return "concept_" + word.trim().toLowerCase();
}

// 2. Physics & Visual Configuration
const container = document.getElementById("mynetwork");
const data = { nodes: nodes, edges: edges };

const options = {
  physics: {
    solver: "forceAtlas2Based",
    forceAtlas2Based: {
      gravitationalConstant: -85,
      centralGravity: 0.01,
      springLength: 160,
      springConstant: 0.05,
      damping: 0.45
    },
    stabilization: {
      enabled: true,
      iterations: 150,
      updateInterval: 25
    }
  },
  edges: {
    smooth: {
      type: "continuous",
      roundness: 0.2
    }
  },
  interaction: {
    hover: true,
    zoomView: true,
    dragView: true
  }
};

const network = new vis.Network(container, data, options);

// Поиск точного заголовка и тематических связей в Wikipedia (с origin=* для браузера)
async function fetchWikipediaData(word) {
  const searchRes = await fetch(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(word)}&srlimit=1&format=json&origin=*`
  ).catch(() => null);

  if (!searchRes || !searchRes.ok) {
    return { wiki: null, relatedTitles: [] };
  }

  const searchJson = await searchRes.json();
  const hits = searchJson?.query?.search || [];
  if (hits.length === 0) {
    return { wiki: null, relatedTitles: [] };
  }

  const bestTitle = hits[0].title;
  const slug = encodeURIComponent(bestTitle.replace(/ /g, "_"));

  const [summaryRes, relatedRes] = await Promise.all([
    fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`).catch(() => null),
    fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent("morelike:" + bestTitle)}&srlimit=8&format=json&origin=*`
    ).catch(() => null)
  ]);

  const wiki = summaryRes && summaryRes.ok ? await summaryRes.json() : null;
  const relatedJson = relatedRes && relatedRes.ok ? await relatedRes.json() : null;
  const relatedTitles = (relatedJson?.query?.search || [])
    .map(item => item.title)
    .filter(title => !title.startsWith("List of "));

  return { wiki, relatedTitles };
}

// 3. Multimodal Bloom Engine (Expands any node dynamically)
async function bloomNode(parentNodeId, word) {
  if (expandedNodes.has(parentNodeId) || loadingNodes.has(parentNodeId)) {
    return;
  }
  loadingNodes.add(parentNodeId);

  const normalizedWord = word.trim().toLowerCase();

  try {
    // Параллельно: Datamuse (триггеры, близкие по смыслу, прилагательные) + Wikipedia
    const [resContext, resMeaning, resProps, wikiBundle] = await Promise.all([
      fetch(`https://api.datamuse.com/words?rel_trg=${encodeURIComponent(normalizedWord)}&max=8`).catch(() => null),
      fetch(`https://api.datamuse.com/words?ml=${encodeURIComponent(normalizedWord)}&max=8`).catch(() => null),
      fetch(`https://api.datamuse.com/words?rel_jjb=${encodeURIComponent(normalizedWord)}&max=6`).catch(() => null),
      fetchWikipediaData(word)
    ]);

    const context = resContext && resContext.ok ? await resContext.json() : [];
    const meaning = resMeaning && resMeaning.ok ? await resMeaning.json() : [];
    const props = resProps && resProps.ok ? await resProps.json() : [];
    const { wiki, relatedTitles } = wikiBundle;

    expandedNodes.add(parentNodeId);

    const newNodes = [];
    const newEdges = [];

    // --- A. WIKIPEDIA PHOTO NODE (if available) ---
    if (wiki && wiki.thumbnail && wiki.thumbnail.source) {
      const photoId = `photo_${++nodeCounter}`;
      newNodes.push({
        id: photoId,
        shape: "circularImage",
        image: wiki.thumbnail.source,
        size: 34,
        borderWidth: 2,
        color: { border: "#ffffff", background: "#050508" },
        title: `Wikipedia: ${wiki.title || word}`
      });
      newEdges.push({
        id: `${parentNodeId}--${photoId}`,
        from: parentNodeId,
        to: photoId,
        length: 130,
        color: { color: "rgba(255, 255, 255, 0.75)", highlight: "#ffffff" },
        width: 1.8,
        title: "Иллюстрация Wikipedia"
      });
    }

    // --- B. WIKIPEDIA CONTEXT CARD (Description) ---
    if (wiki && (wiki.description || wiki.extract)) {
      const summaryText = wiki.description || wiki.extract.slice(0, 60) + "...";
      const descId = `desc_${++nodeCounter}`;
      newNodes.push({
        id: descId,
        label: `✦ ${summaryText}`,
        shape: "box",
        color: { background: "#ffffff", border: "#ffffff" },
        font: { color: "#000000", size: 11, face: "monospace" },
        margin: 8,
        title: wiki.extract || ""
      });
      newEdges.push({
        id: `${parentNodeId}--${descId}`,
        from: parentNodeId,
        to: descId,
        length: 160,
        color: { color: "rgba(255, 255, 255, 0.35)" },
        width: 1,
        title: "Описание Wikipedia"
      });
    }

    // --- C. ОБЪЕДИНЯЕМ КАНДИДАТОВ ИЗ WIKIPEDIA И DATAMUSE ---
    const seenWords = new Set([normalizedWord]);
    const candidates = [];

    // 1) Тематические статьи из Wikipedia (более осмысленные связи)
    relatedTitles.forEach(title => {
      const key = title.trim().toLowerCase();
      if (!seenWords.has(key) && key.length <= 36) {
        seenWords.add(key);
        candidates.push({ word: title.trim(), tier: "wiki", reason: "Похожая тема (Wikipedia)" });
      }
    });

    // 2) Ассоциации и близкие по смыслу понятия из Datamuse
    meaning.forEach(item => {
      const key = item.word.trim().toLowerCase();
      if (!seenWords.has(key) && key.length <= 30) {
        seenWords.add(key);
        candidates.push({ word: item.word.trim(), tier: "core", reason: "Близко по смыслу (Datamuse)" });
      }
    });

    context.forEach(item => {
      const key = item.word.trim().toLowerCase();
      if (!seenWords.has(key) && key.length <= 30) {
        seenWords.add(key);
        candidates.push({ word: item.word.trim(), tier: "core", reason: "Связанная ассоциация (Datamuse)" });
      }
    });

    // 3) Свойства / прилагательные
    props.forEach(item => {
      const key = item.word.trim().toLowerCase();
      if (!seenWords.has(key) && key.length <= 24) {
        seenWords.add(key);
        candidates.push({ word: item.word.trim(), tier: "prop", reason: "Свойство / описание (Datamuse)" });
      }
    });

    // Берём до 14 разнообразных понятий вместо 7
    const selected = candidates.slice(0, 14);
    const addedNodeIds = new Set();
    const addedEdgeIds = new Set();

    selected.forEach((item) => {
      const childId = makeConceptId(item.word);
      if (childId === parentNodeId) return;

      const isWiki = item.tier === "wiki";
      const isCore = item.tier === "core";

      if (!nodes.get(childId) && !addedNodeIds.has(childId)) {
        addedNodeIds.add(childId);
        newNodes.push({
          id: childId,
          label: `${item.word} +`,
          concept: item.word,
          color: {
            background: isWiki ? "#bae6fd" : isCore ? "#ffffff" : "#0f172a",
            border: isWiki ? "#38bdf8" : "#ffffff"
          },
          font: {
            color: (isWiki || isCore) ? "#000000" : "#ffffff",
            size: isWiki ? 14 : isCore ? 13 : 12,
            face: "monospace"
          },
          shape: "box",
          margin: 7,
          borderWidth: 1,
          title: item.reason
        });
      }

      const edgeId = [parentNodeId, childId].sort().join("--");
      if (!edges.get(edgeId) && !addedEdgeIds.has(edgeId)) {
        addedEdgeIds.add(edgeId);
        newEdges.push({
          id: edgeId,
          from: parentNodeId,
          to: childId,
          length: isWiki ? 170 : isCore ? 150 : 210,
          color: {
            color: isWiki
              ? "rgba(56, 189, 248, 0.55)"
              : isCore
                ? "rgba(255, 255, 255, 0.45)"
                : "rgba(255, 255, 255, 0.2)",
            highlight: "#ffffff"
          },
          width: isWiki ? 1.8 : isCore ? 1.3 : 1,
          title: item.reason
        });
      }
    });

    if (newNodes.length > 0) nodes.add(newNodes);
    if (newEdges.length > 0) edges.add(newEdges);

    const parent = nodes.get(parentNodeId);
    if (parent && parent.label && parent.label.endsWith(" +")) {
      nodes.update({ id: parentNodeId, label: parent.concept || word });
    }
  } catch (err) {
    console.error("Bloom error:", err);
  } finally {
    loadingNodes.delete(parentNodeId);
  }
}

// 4. Main Search Function (Initial Root Bloom)
async function searchWord() {
  const input = document.getElementById("wordInput");
  const word = input.value.trim();
  if (!word) return;

  nodes.clear();
  edges.clear();
  expandedNodes.clear();
  loadingNodes.clear();
  nodeCounter = 0;

  const rootId = makeConceptId(word);
  nodes.add({
    id: rootId,
    label: word,
    concept: word,
    shape: "circle",
    size: 34,
    color: {
      background: "#ffffff",
      border: "#ffffff",
      highlight: { background: "#ffffff", border: "#ffffff" }
    },
    font: { color: "#000000", size: 20, face: "monospace", bold: true },
    borderWidth: 3,
    shadow: {
      enabled: true,
      color: "rgba(255, 255, 255, 0.6)",
      size: 25,
      x: 0,
      y: 0
    }
  });

  input.value = "";

  await bloomNode(rootId, word);
}

// 5. Interactive Click: Click ANY node to bloom further!
network.on("click", async function (params) {
  if (!params.nodes || params.nodes.length === 0) return;

  const clickedId = params.nodes[0];
  const nodeData = nodes.get(clickedId);
  if (!nodeData) return;

  if (clickedId.startsWith("photo_") || clickedId.startsWith("desc_")) {
    return;
  }

  const word = nodeData.concept || nodeData.label.replace(" +", "");
  await bloomNode(clickedId, word);
});

// 6. Enter Key trigger
document.getElementById("wordInput").addEventListener("keypress", (e) => {
  if (e.key === "Enter") searchWord();
});
