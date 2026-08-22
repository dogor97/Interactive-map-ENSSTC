document.addEventListener('DOMContentLoaded', function () {
  const map = L.map('map').setView([4.570868, -74.297333], 6);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors'
  }).addTo(map);

  const teacherMarkers = L.markerClusterGroup({
    showCoverageOnHover: false,
    spiderfyOnMaxZoom: true,
    disableClusteringAtZoom: 16,
    maxClusterRadius: 45
  }).addTo(map);
  const apiUrl = window.location.port === '3000'
    ? '/api/teachers?all=true'
    : 'http://localhost:3000/api/teachers?all=true';

  const status = L.control({ position: 'topright' });
  status.onAdd = function () {
    const element = L.DomUtil.create('div', 'map-status');
    element.textContent = 'Loading teacher locations...';
    return element;
  };
  status.addTo(map);

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>'"]/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[character]));
  }

  async function loadTeacherMarkers() {
    try {
      const response = await fetch(apiUrl);
      if (!response.ok) {
        throw new Error(`Teacher API returned ${response.status}`);
      }
      const json = await response.json();

      teacherMarkers.clearLayers();
      const bounds = [];

      (json.data || []).forEach(teacher => {
        const latitude = Number(teacher.location?.latitude);
        const longitude = Number(teacher.location?.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

        const marker = L.marker([latitude, longitude]).bindPopup(`
          <strong>${escapeHtml(teacher.name)}</strong><br>
          <strong>Workplace:</strong> ${escapeHtml(teacher.workplace)}<br>
          <strong>Town:</strong> ${escapeHtml(teacher.town)}<br>
          <strong>Role:</strong> ${escapeHtml(teacher.role)}<br>
          <small>${escapeHtml(teacher.location.matched_address)}</small>
        `);

        teacherMarkers.addLayer(marker);
        bounds.push([latitude, longitude]);
      });

      if (bounds.length > 0) {
        map.fitBounds(bounds, { padding: [30, 30] });
      }
      status.getContainer().textContent = `${bounds.length} teacher locations mapped`;
      console.log(`Teachers mapped: ${bounds.length}/${json.data?.length || 0}`);
    } catch (error) {
      status.getContainer().textContent = 'Could not load teacher locations';
      console.error('Error fetching teacher locations:', error);
    }
  }

  loadTeacherMarkers();
});