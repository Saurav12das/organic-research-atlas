(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const safeUrl = (url) => /^https?:\/\//i.test(url) ? esc(url) : "";
  const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
  const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const fieldFor = { topic:"topics", country:"country", region:"region", design:"design", practice:"practices", crop:"crops", soil:"soil", climate:"climate" };
  const filters = Object.keys(fieldFor);
  const map = L.map("map", { zoomControl:false, fadeAnimation:false, minZoom:0.5, maxZoom:16, zoomSnap:0.25,
    scrollWheelZoom:false }).setView([24,-12],2);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/">Leaflet</a>');
  L.control.zoom({position:"topright"}).addTo(map);
  map.createPane("geography").style.zIndex = 180;
  map.createPane("stateBorders").style.zIndex = 185;
  map.createPane("geographyLabels").style.zIndex = 240;
  map.getPane("geographyLabels").style.pointerEvents = "none";
  map.createPane("townNames").style.zIndex = 440;
  map.getPane("townNames").style.pointerEvents = "none";
  const markers = L.layerGroup().addTo(map);
  const labels = L.layerGroup();
  const worldCredit = '<a href="https://www.naturalearthdata.com/">Natural Earth</a>';

  async function readJSON(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error("Could not load " + path);
    return response.json();
  }

  async function drawWorld() {
    // The local base stays underneath the detailed tiles, including when a tile fails.
    let geography;
    try { geography = await readJSON("data/countries.geojson"); }
    catch { geography = await readJSON("data/land.geojson"); }
    L.geoJSON(geography, { pane:"geography", interactive:false, attribution:worldCredit,
      style:{color:"#b5c0ae", weight:0.85, fillColor:"#f4f2df", fillOpacity:1} }).addTo(map);
  }
  drawWorld().catch(() => { document.querySelector(".map-note").append(" The local basemap could not load."); });

  const labelPlaces = [
    [58,-103,"North America"],[-13,-63,"South America"],[60,24,"Europe"],[10,22,"Africa"],
    [47,82,"Asia"],[-25,135,"Australia"],[20,-41,"Atlantic Ocean",true],[-24,75,"Indian Ocean",true],[10,-137,"Pacific Ocean",true]
  ];
  labelPlaces.forEach(([lat,lng,name,water]) => L.marker([lat,lng], {
    pane:"geographyLabels",interactive:false,keyboard:false,
    icon:L.divIcon({className:"map-label"+(water?" water":""),html:name,iconSize:[120,16],iconAnchor:[60,8]})
  }).addTo(labels));
  const states = L.layerGroup();
  const stateLabels = L.layerGroup();
  async function drawStates() {
    const boundaries = await readJSON("data/us-states.geojson");
    L.geoJSON(boundaries, {pane:"stateBorders",interactive:false,
      style:{color:"#a4b5a3",weight:0.8,fill:false}}).addTo(states);
    for (const feature of boundaries.features) {
      const {code,center} = feature.properties;
      L.marker(center, {pane:"geographyLabels",interactive:false,keyboard:false,
        icon:L.divIcon({className:"state-label",html:esc(code),iconSize:[25,12],iconAnchor:[12,6]})
      }).addTo(stateLabels);
    }
  }
  // State outlines are local, so regional views keep their geographic context.
  drawStates().catch(() => {});
  const tileURL = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/";
  const tiles = L.tileLayer(tileURL+"World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    noWrap:true,maxZoom:16,attribution:'Tiles © <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, OpenStreetMap contributors'
  });
  function setMapDetail() {
    if (map.getZoom() >= 2.75) states.addTo(map); else states.remove();
    if (map.getZoom() >= 3.25 && map.getZoom() < 5) stateLabels.addTo(map); else stateLabels.remove();
    if (map.getZoom() >= 5) { labels.remove(); tiles.addTo(map); }
    else { tiles.remove(); labels.addTo(map); }
  }
  setMapDetail();

  let atlas, sources, projects;
  let records = [], visible = [], selected = null;
  const markerFor = new Map();
  const category = (p) => {
    if (p.design === "Randomized diet trial") return "diet";
    if (["Prospective cohort","Paired farm study"].includes(p.design)) return "cohort";
    return "field";
  };
  const coord = (p) => [p.lat,p.lng];
  const countLabel = (n,s) => n+" "+s+(n===1?"":"s");
  function sourceLink(id, label) {
    const s=sources.get(id);
    return s ? '<a href="'+safeUrl(s.url)+'" target="_blank" rel="noopener">'+esc(label || s.title)+' ↗</a>' : "";
  }
  function fitProjects(rows) {
    if (!rows.length) return;
    map.fitBounds(L.latLngBounds(rows.map((r)=>coord(r.project))), {
      paddingTopLeft:[32,43],paddingBottomRight:[32,35],maxZoom:6,animate:false});
  }
  function popupContent(row, options) {
    const p=row.project;
    const choices = options.length > 1 ? '<label class="popup-choices">Researchers at this point<select aria-label="Researchers at this point">'+
      options.map((r)=>'<option value="'+esc(r.key)+'"'+(r.key===row.key?" selected":"")+'>'+esc(r.name+" · "+r.project.city)+'</option>').join("")+'</select></label>' : "";
    return '<div class="popup">'+choices+'<p class="meta">'+esc(p.location_type+" · "+p.city+", "+p.country)+'</p>'+
      '<h3>'+esc(row.name)+'</h3><p class="aff">'+esc(row.institution)+'<br>'+esc(row.role)+'</p>'+
      '<div class="project"><span class="meta">'+esc(p.design+" · "+p.period)+'</span><strong>'+esc(p.name)+'</strong></div>'+
      '<p>'+esc(p.focus)+'</p><p class="topics">'+p.topics.map(esc).join(" · ")+'</p>'+
      '<div class="source-links">'+(row.source_id===p.sources[0]?sourceLink(row.source_id,"Project & role source"):sourceLink(row.source_id,"Role source")+' '+sourceLink(p.sources[0],"Project source"))+
      ' <a href="#coverage" data-evidence="'+esc(p.id)+'">Read findings ↓</a></div></div>';
  }
  function markCurrent() {
    $("results").querySelectorAll("button").forEach((b) => {
      if (b.dataset.key === selected?.key) b.setAttribute("aria-current","true");
      else b.removeAttribute("aria-current");
    });
  }
  function choose(row, zoomIn) {
    if (!row) return;
    if (zoomIn) {
      $("map").scrollIntoView({block:"nearest",behavior:"instant"});
      map.setView(coord(row.project),Math.max(map.getZoom(),5),{animate:false});
    }
    const group=markerFor.get(row.project.id);
    if (!group) return;
    const options=visible.filter((r)=>group.projectIds.has(r.project.id));
    const popup=L.popup({maxWidth:Math.min(323,map.getSize().x-64),minWidth:170,
      maxHeight:Math.max(170,map.getSize().y-145),autoPanPaddingTopLeft:[16,86],autoPanPaddingBottomRight:[16,15],offset:[0,-7]})
      .setLatLng(group.marker.getLatLng()).setContent(popupContent(row,options)).openOn(map);
    selected=row;
    markCurrent();
    history.replaceState(null,"",location.pathname+location.search+"#r="+encodeURIComponent(row.researcher_id)+"&p="+encodeURIComponent(row.project.id));
    const element=popup.getElement();
    element.querySelector("select")?.addEventListener("change",(e)=>{
      const next=options.find((r)=>r.key===e.target.value);
      choose(next,false);
      map.getContainer().querySelector(".popup-choices select")?.focus({preventScroll:true});
    });
    element.querySelector("[data-evidence]").addEventListener("click",()=>{
      $("study").value=row.project.id;
      renderEvidence();
    });
  }

  function drawMarkers() {
    markers.clearLayers();
    markerFor.clear();
    const groups=[];
    for (const id of new Set(visible.map((r)=>r.project.id))) {
      const p=projects.get(id), point=map.project(coord(p));
      let group=groups.find((g)=>g.point.distanceTo(point)<28);
      if (!group) { group={point,projects:[]}; groups.push(group); }
      group.projects.push(p);
    }
    const townPositions=[];
    for (const g of groups) {
      const first=g.projects[0], n=g.projects.length;
      const projectIds=new Set(g.projects.map((p)=>p.id));
      const title=g.projects.map((p)=>p.name).join(" · ");
      const marker=L.marker(coord(first), {title,alt:title,icon:L.divIcon({
        className:"atlas-pin "+category(first)+(n>1?" group":"")+(new Set(g.projects.map(category)).size>1?" mixed":""),
        html:n>1?"<b>"+n+"</b>":"",iconSize:[26,26],iconAnchor:[13,13]})})
        .bindTooltip(esc(title),{direction:"top",offset:[0,-9]})
        .on("click",()=>choose(visible.find((r)=>r.project.id===first.id),false)).addTo(markers);
      marker.getElement().setAttribute("aria-label",title);
      if (map.getZoom() >= 5 && n===1 && townPositions.every((point)=>
        Math.abs(g.point.x-point.x)>110 || Math.abs(g.point.y-point.y)>16)) {
        L.marker(coord(first),{pane:"townNames",interactive:false,keyboard:false,
          icon:L.divIcon({className:"town-label",html:esc(first.city.split(",")[0]),iconSize:[100,15],iconAnchor:[-12,7]})
        }).addTo(markers);
        townPositions.push(g.point);
      }
      for (const id of projectIds) markerFor.set(id,{marker,projectIds});
    }
  }
  map.on("zoomend",()=>{
    setMapDetail();
    map.closePopup();
    drawMarkers();
  });
  map.on("popupclose",()=>{
    selected=null;
    markCurrent();
    if (location.hash.startsWith("#r=")) history.replaceState(null,"",location.pathname+location.search);
  });

  function renderList() {
    $("results").innerHTML=visible.map((r)=>'<li><button type="button" data-key="'+esc(r.key)+'"><i aria-hidden="true" class="record-dot '+category(r.project)+'"></i><span>'+
      '<span class="record-name">'+esc(r.name)+'</span><span class="record-inst">'+esc(r.institution)+'</span>'+
      '<span class="record-place">'+esc(r.project.city+" · "+r.project.country)+'</span></span><span class="chev" aria-hidden="true">↗</span></button></li>').join("") ||
      '<li class="empty">No researchers match these filters. Reset the filters to see the full directory.</li>';
    $("result-count").textContent=countLabel(new Set(visible.map((r)=>r.researcher_id)).size,"researcher");
    markCurrent();
  }
  function renderEvidence() {
    const id=$("study").value, p=projects.get(id);
    if (!p) { $("finding").textContent="No studies match the current filters."; $("study-links").replaceChildren(); return; }
    const team=records.filter((r)=>r.project.id===id);
    $("study-links").innerHTML='<span class="meta">Credited researchers</span>'+team.map((r)=>
      '<button type="button" data-key="'+esc(r.key)+'">'+esc(r.name)+' ↗</button>').join("")+
      '<span class="meta project-sources">Project sources</span>'+p.sources.map((s)=>sourceLink(s)).join("");
    const findings=atlas.evidence.filter((e)=>e.project_id===id);
    $("finding").innerHTML='<div class="meta">'+esc(p.design+" · "+p.period)+'</div><h3>'+esc(p.name)+'</h3>'+
      (findings.map((e)=>{
        const ci=e.ci95_low!=null?" (95% CI "+e.ci95_low+"–"+e.ci95_high+")":"";
        const result=e.estimate!=null?'<dt>Estimate</dt><dd>'+esc(e.measure+" "+e.estimate+ci)+'</dd>':"";
        return '<div class="evidence-record"><dl><dt>Exposure</dt><dd>'+esc(e.exposure)+'</dd><dt>Comparison</dt><dd>'+esc(e.comparator)+
          '</dd><dt>Outcome</dt><dd>'+esc(e.outcome)+'</dd>'+result+'</dl><p>'+esc(e.finding)+'</p><p class="limits"><strong>Study limits.</strong> '+
          esc(e.limitation)+'</p>'+sourceLink(e.source_id,"Study source"+(e.year?" · "+e.year:""))+'</div>';
      }).join("") || '<p>No findings have been indexed for this project yet.</p>');
  }
  function updateStudyOptions() {
    const current=$("study").value;
    const ids=[...new Set(visible.map((r)=>r.project.id))].sort((a,b)=>projects.get(a).name.localeCompare(projects.get(b).name));
    $("study").replaceChildren(...ids.map((id)=>new Option(projects.get(id).name,id)));
    if (ids.includes(current)) $("study").value=current;
    $("study").disabled=!ids.length;
    $("evidence-count").textContent=countLabel(ids.length,"project");
    renderEvidence();
  }
  function renderMatrix() {
    const axis=$("axis").value;
    const cols=unique(visible.map((r)=>r.project[axis]));
    const rows=unique(visible.filter((r)=>r.project[axis]).flatMap((r)=>r.project.practices));
    $("matrix").innerHTML=rows.length?'<thead><tr><th scope="col">Practice</th>'+cols.map((c)=>'<th scope="col">'+esc(c)+'</th>').join("")+'</tr></thead><tbody>'+
      rows.map((practice)=>'<tr><th scope="row">'+esc(practice)+'</th>'+cols.map((col)=>{
        const count=new Set(visible.filter((r)=>r.project[axis]===col && r.project.practices.includes(practice)).map((r)=>r.researcher_id)).size;
        return count?'<td><button type="button" data-practice="'+esc(practice)+'" data-context="'+esc(col)+'" aria-label="'+esc(practice+", "+col+", "+countLabel(count,"researcher"))+'">'+count+'</button></td>':'<td>0</td>';
      }).join("")+'</tr>').join("")+'</tbody>':'<caption>No matching projects have both a recorded practice and this context.</caption>';
  }
  function applyFilters(fit=false) {
    map.closePopup();
    $("state-filter").hidden=$("country").value!=="United States";
    const words=fold($("search").value.trim()).split(/\s+/).filter(Boolean);
    visible=records.filter((r)=>words.every((w)=>r.haystack.includes(w)) && filters.every((key)=>{
      const value=$(key).value, field=r.project[fieldFor[key]];
      return !value || (Array.isArray(field)?field.includes(value):field===value);
    }));
    renderList();drawMarkers();updateStudyOptions();renderMatrix();
    $("fit").disabled=!visible.length;
    if (fit) fitProjects(visible);
  }
  function syncURL() {
    const url=new URL(location.href);
    for (const key of ["search",...filters]) {
      if ($(key).value) url.searchParams.set(key,$(key).value);
      else url.searchParams.delete(key);
    }
    history.replaceState(null,"",url.pathname+url.search+url.hash);
  }
  function clearFilters() {
    for (const key of ["search",...filters]) $(key).value="";
  }
  function bindControls() {
    $("search").addEventListener("input",()=>{applyFilters(true);syncURL();});
    for (const key of filters) $(key).addEventListener("change",()=>{
      if (key==="region" && $("region").value) $("country").value="United States";
      if (key==="country" && $("country").value!=="United States") $("region").value="";
      applyFilters(true);syncURL();
    });
    $("reset").addEventListener("click",()=>{clearFilters();applyFilters(true);syncURL();});
    $("fit").addEventListener("click",()=>{map.closePopup();fitProjects(visible);});
    $("more").addEventListener("click",()=>{
      const open=$("more-filters").hidden;
      $("more-filters").hidden=!open;
      $("more").setAttribute("aria-expanded",open);
      $("more").lastElementChild.textContent=open?"−":"+";
    });
    $("results").addEventListener("click",(e)=>{
      const key=e.target.closest("[data-key]")?.dataset.key;
      if (key) choose(visible.find((r)=>r.key===key),true);
    });
    $("study").addEventListener("change",renderEvidence);
    $("study-links").addEventListener("click",(e)=>{
      const key=e.target.closest("button")?.dataset.key;
      if (!key) return;
      const row=records.find((r)=>r.key===key);
      if (!visible.includes(row)) { clearFilters();applyFilters();syncURL(); }
      choose(row,true);
    });
    $("axis").addEventListener("change",renderMatrix);
    $("matrix").addEventListener("click",(e)=>{
      const button=e.target.closest("button[data-practice]");
      if (!button) return;
      $("practice").value=button.dataset.practice;
      $($("axis").value).value=button.dataset.context;
      applyFilters(true);syncURL();$("atlas").scrollIntoView();
    });
  }
  async function init() {
    atlas=await readJSON("data/atlas.json");
    projects=byId(atlas.projects);sources=byId(atlas.sources);
    const people=byId(atlas.researchers);
    records=atlas.contributions.map((credit)=>{
      const p=projects.get(credit.project_id),name=people.get(credit.researcher_id).name;
      const findings=atlas.evidence.filter((e)=>e.project_id===p.id);
      const haystack=fold([name,credit.institution,credit.role,p.name,p.city,p.country,p.region,p.design,p.focus,p.soil,p.climate,
        ...p.topics,...p.practices,...p.crops,...findings.map((e)=>e.outcome+" "+e.finding)].join(" "));
      return {...credit,name,project:p,haystack,key:credit.researcher_id+"/"+p.id};
    }).sort((a,b)=>a.name.localeCompare(b.name));
    const params=new URLSearchParams(location.search), deepLink=new URLSearchParams(location.hash.slice(1));
    for (const key of filters) {
      const values=unique(atlas.projects.flatMap((p)=>p[fieldFor[key]]??[]));
      $(key).append(...values.map((v)=>new Option(v,v)));
      if (values.includes(params.get(key))) $(key).value=params.get(key);
    }
    if ($("region").value) $("country").value="United States";
    $("search").value=params.get("search")||"";
    $("stats").innerHTML=[[atlas.researchers.length,"researchers"],[atlas.projects.length,"projects"],
      [unique(atlas.projects.map((p)=>p.country)).length,"countries"]].map(([n,label])=>'<span><strong>'+n+'</strong> '+label+'</span>').join("");
    $("version").textContent="Source review · "+atlas.reviewed_on;
    const cfg=window.ATLAS_CONFIG||{};
    if (cfg.githubRepo) $("issue-link").href="https://github.com/"+cfg.githubRepo+"/issues/new?template=add-researcher.yml";
    if (cfg.submissionFormUrl && safeUrl(cfg.submissionFormUrl)) { $("form-link").href=cfg.submissionFormUrl;$("form-link").hidden=false; }
    bindControls();
    if (filters.slice(3).some((k)=>$(k).value)) $("more").click();
    applyFilters(true);
    if (deepLink.has("r")) {
      const row=visible.find((r)=>r.researcher_id===deepLink.get("r") && (!deepLink.has("p")||r.project.id===deepLink.get("p")));
      if (row) choose(row,true);
    }
  }
  init().catch((err)=>{console.error(err);$("result-count").textContent="Directory unavailable";$("results").innerHTML='<li class="empty">The research database could not be loaded. Reload the page to try again.</li>';});
})();
