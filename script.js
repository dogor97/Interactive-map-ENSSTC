document.addEventListener('DOMContentLoaded', function () {
  /*******************
   * Map & base layer
   *******************/
  const map = L.map('map').setView([42.3601, -71.0589], 12);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors'
  }).addTo(map);

  /*************************
   * MBTA live train markers
   *************************/
  let trainMarkers = {};

  // MBTA official colors (with Green branches separated)
  const lineColors = {
    Red: '#DA291C',
    Orange: '#ED8B00',
    Blue: '#003DA5',
    'Green-B': '#00843D',
    'Green-C': '#00843D',
    'Green-D': '#00843D',
    'Green-E': '#00843D'
  };

  // Format route IDs into labels (Green-B → Green B)
  const routeLabel = (id) => (id ? id.replace('-', ' ') : 'Unknown');

  // Custom train icon (colored circle)
  function createTrainIcon(color) {
    return L.divIcon({
      className: 'train-icon',
      html: `<div style="
        background-color:${color};
        width:12px;height:12px;border-radius:50%;
        border:2px solid white;box-shadow:0 2px 4px rgba(0,0,0,.4);
      "></div>`,
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });
  }

  // Fetch and update MBTA train positions
  async function updateTrainPositions() {
    try {
      const url = 'https://api-v3.mbta.com/vehicles?filter[route_type]=0,1&include=route,stop';
      const resp = await fetch(url);
      const json = await resp.json();

      // Build stop lookup
      const stopNameById = {};
      if (Array.isArray(json.included)) {
        json.included.forEach(item => {
          if (item.type === 'stop') {
            stopNameById[item.id] = item.attributes?.name || '';
          }
        });
      }

      // Remove old markers
      Object.values(trainMarkers).forEach(m => m.remove());
      trainMarkers = {};

      // Add train markers
      (json.data || []).forEach(v => {
        const lat = v?.attributes?.latitude;
        const lon = v?.attributes?.longitude;
        if (lat == null || lon == null) return;

        const routeId = v?.relationships?.route?.data?.id || 'Unknown';
        const color = lineColors[routeId] || '#666';
        const dir = v?.attributes?.direction_id === 0 ? 'Outbound' : 'Inbound';
        const status = v?.attributes?.current_status || 'In Transit';

        const speedMps = v?.attributes?.speed;
        const speedMph = (typeof speedMps === 'number') ? Math.round(speedMps * 2.237) : '—';

        const stopId = v?.relationships?.stop?.data?.id || null;
        const stopName = stopId && stopNameById[stopId] ? stopNameById[stopId] : '';

        const atText = (status === 'STOPPED_AT' && stopName) ? ` at <em>${stopName}</em>` : '';

        const popupHtml = `
          <strong>Line:</strong> ${routeLabel(routeId)}<br>
          <strong>Direction:</strong> ${dir}<br>
          <strong>Status:</strong> ${status}${atText}<br>
          <strong>Speed:</strong> ${speedMph} mph
        `;

        const marker = L.marker([lat, lon], { icon: createTrainIcon(color) })
          .bindPopup(popupHtml)
          .addTo(map);

        trainMarkers[v.id] = marker;
      });

      console.log('Trains updated:', Object.keys(trainMarkers).length);
    } catch (e) {
      console.error('Error fetching MBTA vehicles:', e);
    }
  }

  // Initial load + refresh every 10s
  updateTrainPositions();
  setInterval(updateTrainPositions, 10000);

  /*********
   * Legend
   *********/
  const legend = L.control({ position: 'bottomright' });
  legend.onAdd = function () {
    const div = L.DomUtil.create('div', 'legend');
    div.innerHTML = '<h4>MBTA Lines</h4>';
    Object.entries(lineColors).forEach(([id, color]) => {
      div.innerHTML += `
        <div style="margin:5px 0;">
          <span style="
            display:inline-block;width:12px;height:12px;margin-right:6px;
            background:${color};border-radius:50%;border:1px solid #fff;
            box-shadow:0 1px 2px rgba(0,0,0,.2);
          "></span>${routeLabel(id)}
        </div>`;
    });
    return div;
  };
  legend.addTo(map);
});