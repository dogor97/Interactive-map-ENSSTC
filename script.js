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
  const apiUrl = '/api/teachers?all=true';
  let adminSession = sessionStorage.getItem('ensstc-admin-session');

  const status = L.control({ position: 'topright' });
  status.onAdd = function () {
    const element = L.DomUtil.create('div', 'map-status');
    element.textContent = 'Loading Normalistas locations...';
    return element;
  };
  status.addTo(map);

  let submissionMarker = null;
  let pickingSubmissionLocation = false;
  const submissionControl = L.control({ position: 'bottomright' });
  submissionControl.onAdd = function () {
    const element = L.DomUtil.create('div', 'submission-control');
    element.innerHTML = `
      <button type="button" class="submission-toggle" aria-expanded="false">Agrega tu punto</button>
      <form class="submission-panel" hidden>
        <strong>Envía un punto</strong>
        <p class="submission-instructions">Completa el formulario y ubica el marcador en el mapa.</p>
        <div class="submission-fields">
          <label>Nombre<input name="name" required></label>
          <label>Número de identificación<input name="id_number" required></label>
          <label>Teléfono<input name="phone" required></label>
          <label>Correo electrónico<input name="email" type="email" required></label>
          <label>Último título obtenido<input name="last_degree" required></label>
          <label>Municipio<input name="town" required></label>
          <label>Lugar de trabajo<input name="workplace" required></label>
          <label>Cargo<input name="role" required></label>
          <label>Nivel educativo<input name="education_level" required></label>
          <label>Tipo de entidad<select name="entity_type" required>
            <option value="">Elige una opción</option>
            <option value="Entidad publica">Entidad pública</option>
            <option value="Entidad privada">Entidad privada</option>
          </select></label>
          <label>Contexto<select name="context" required>
            <option value="">Elige una opción</option>
            <option>Rural</option>
            <option>Urbano</option>
          </select></label>
          <label>Nombre del jefe<input name="boss_name" required></label>
          <label>Teléfono del jefe<input name="boss_phone" required></label>
          <label>Latitud<input name="latitude" type="number" step="any" min="-90" max="90" required></label>
          <label>Longitud<input name="longitude" type="number" step="any" min="-180" max="180" required></label>
        </div>
        <button type="button" class="pick-location">Ubicar marcador en el mapa</button>
        <button type="submit" class="submit-point">Enviar para verificación</button>
        <span class="submission-message" role="status"></span>
      </form>
    `;
    L.DomEvent.disableClickPropagation(element);
    L.DomEvent.disableScrollPropagation(element);
    return element;
  };
  submissionControl.addTo(map);

  const submissionElement = submissionControl.getContainer();
  const submissionPanel = submissionElement.querySelector('.submission-panel');
  const submissionToggle = submissionElement.querySelector('.submission-toggle');
  const submissionForm = submissionElement.querySelector('form');
  const submissionMessage = submissionElement.querySelector('.submission-message');
  const latitudeInput = submissionForm.elements.latitude;
  const longitudeInput = submissionForm.elements.longitude;

  submissionToggle.addEventListener('click', () => {
    const isOpen = submissionToggle.getAttribute('aria-expanded') === 'true';
    submissionToggle.setAttribute('aria-expanded', String(!isOpen));
    submissionPanel.hidden = isOpen;
  });

  submissionElement.querySelector('.pick-location').addEventListener('click', event => {
    pickingSubmissionLocation = true;
    event.currentTarget.textContent = 'Haz clic en el mapa para ubicarlo';
    submissionMessage.textContent = 'Elige el punto exacto en el mapa.';
  });

  map.on('click', event => {
    if (!pickingSubmissionLocation) return;
    const { lat, lng } = event.latlng;
    latitudeInput.value = lat.toFixed(7);
    longitudeInput.value = lng.toFixed(7);
    if (submissionMarker) map.removeLayer(submissionMarker);
    submissionMarker = L.marker([lat, lng], { draggable: true }).addTo(map);
    submissionMarker.bindPopup('Ubicación del envío').openPopup();
    submissionMarker.on('dragend', dragEvent => {
      const position = dragEvent.target.getLatLng();
      latitudeInput.value = position.lat.toFixed(7);
      longitudeInput.value = position.lng.toFixed(7);
    });
    pickingSubmissionLocation = false;
    submissionElement.querySelector('.pick-location').textContent = 'Ubicar marcador en el mapa';
    submissionMessage.textContent = 'Ubicación seleccionada. Puedes ajustar las coordenadas.';
  });

  submissionForm.addEventListener('submit', async event => {
    event.preventDefault();
    const formData = new FormData(submissionForm);
    const person = Object.fromEntries(['name', 'id_number', 'phone', 'email', 'last_degree', 'town', 'workplace', 'role', 'education_level', 'entity_type', 'context', 'boss_name', 'boss_phone']
      .map(field => [field, formData.get(field).trim()]));
    const location = {
      latitude: Number(formData.get('latitude')),
      longitude: Number(formData.get('longitude'))
    };
    const submitButton = submissionElement.querySelector('.submit-point');
    submitButton.disabled = true;
    submissionMessage.textContent = 'Enviando...';
    try {
      const response = await fetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ person, location })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit point');
      submissionMessage.textContent = 'Enviado para verificación del administrador.';
      submissionForm.reset();
      if (submissionMarker) {
        map.removeLayer(submissionMarker);
        submissionMarker = null;
      }
      loadTeacherMarkers();
    } catch (error) {
      submissionMessage.textContent = error.message;
    } finally {
      submitButton.disabled = false;
    }
  });

  const adminControl = L.control({ position: 'bottomleft' });
  adminControl.onAdd = function () {
    const element = L.DomUtil.create('div', 'admin-control');
    element.innerHTML = `
      <button type="button" class="admin-toggle" aria-expanded="false">Admin</button>
      <div class="admin-panel" hidden>
        <strong>Admin verification</strong>
        <div class="admin-login-row">
          <input type="password" class="admin-password" placeholder="Password" aria-label="Admin password">
          <button type="button" class="admin-login">Sign in</button>
        </div>
        <span class="admin-message" role="status"></span>
      </div>
    `;
    L.DomEvent.disableClickPropagation(element);
    return element;
  };
  adminControl.addTo(map);

  const adminElement = adminControl.getContainer();
  const adminPanel = adminElement.querySelector('.admin-panel');
  const adminMessage = adminElement.querySelector('.admin-message');
  const passwordInput = adminElement.querySelector('.admin-password');
  const adminToggle = adminElement.querySelector('.admin-toggle');

  adminToggle.addEventListener('click', () => {
    const isOpen = adminToggle.getAttribute('aria-expanded') === 'true';
    adminToggle.setAttribute('aria-expanded', String(!isOpen));
    adminPanel.hidden = isOpen;
    if (!isOpen && !adminSession) passwordInput.focus();
  });

  if (adminSession) {
    adminMessage.textContent = 'Signed in';
    adminElement.querySelector('.admin-login').textContent = 'Sign out';
  }

  adminElement.querySelector('.admin-login').addEventListener('click', async () => {
    if (adminSession) {
      adminSession = null;
      sessionStorage.removeItem('ensstc-admin-session');
      adminMessage.textContent = 'Signed out';
      adminElement.querySelector('.admin-login').textContent = 'Sign in';
      return;
    }

    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput.value })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Sign in failed');
      adminSession = result.session;
      sessionStorage.setItem('ensstc-admin-session', adminSession);
      passwordInput.value = '';
      adminMessage.textContent = 'Signed in';
      adminElement.querySelector('.admin-login').textContent = 'Sign out';
      adminToggle.setAttribute('aria-expanded', 'false');
      adminPanel.hidden = true;
      loadTeacherMarkers();
    } catch (error) {
      adminMessage.textContent = error.message;
    }
  });

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>'"]/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[character]));
  }

  function markerIcon(verified) {
    return L.divIcon({
      className: `teacher-marker ${verified ? 'is-verified' : 'is-unverified'}`,
      html: '<span></span>',
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      popupAnchor: [0, -9]
    });
  }

  async function verifyTeacher(teacher, marker, location) {
    const response = await fetch('/api/admin/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-session': adminSession
      },
      body: JSON.stringify({ person: teacher, location })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not verify location');
    teacher.verified = true;
    teacher.location = location;
    marker.setLatLng([location.latitude, location.longitude]);
    marker.setIcon(markerIcon(true));
    marker.setPopupContent(popupContent(teacher));
    marker.closePopup();
  }

  function popupContent(teacher) {
    const latitude = Number(teacher.location?.latitude);
    const longitude = Number(teacher.location?.longitude);
    const matchedAddress = teacher.location?.matched_address;
    const showMatchedAddress = matchedAddress && matchedAddress !== 'Manually entered coordinates';
    return `
      <strong>${escapeHtml(teacher.name)}</strong><br>
      <strong>Workplace:</strong> ${escapeHtml(teacher.workplace)}<br>
      <strong>Town:</strong> ${escapeHtml(teacher.town)}<br>
      <strong>Role:</strong> ${escapeHtml(teacher.role)}<br>
      ${showMatchedAddress ? `<small>${escapeHtml(matchedAddress)}</small>` : ''}
      ${teacher.verified ? '<br><strong class="verified-label">Verified</strong>' : ''}
      ${adminSession && !teacher.verified ? `
        <div class="coordinate-editor">
          <label>Latitude <input class="coordinate-latitude" type="number" step="any" min="-90" max="90" value="${latitude}"></label>
          <label>Longitude <input class="coordinate-longitude" type="number" step="any" min="-180" max="180" value="${longitude}"></label>
          <button type="button" class="verify-location">Save exact point</button>
          <small class="coordinate-help">Use decimal degrees, for example 6.8435992, -72.6939627.</small>
          <span class="coordinate-error" role="alert"></span>
        </div>
      ` : ''}
    `;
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

        const marker = L.marker([latitude, longitude], { icon: markerIcon(teacher.verified) })
          .bindPopup(popupContent(teacher));

        marker.on('popupopen', event => {
          const verifyButton = event.popup.getElement().querySelector('.verify-location');
          if (!verifyButton) return;
          verifyButton.onclick = async () => {
            verifyButton.disabled = true;
            verifyButton.textContent = 'Saving...';
            const latitudeInput = event.popup.getElement().querySelector('.coordinate-latitude');
            const longitudeInput = event.popup.getElement().querySelector('.coordinate-longitude');
            const errorElement = event.popup.getElement().querySelector('.coordinate-error');
            const exactLatitude = Number(latitudeInput.value);
            const exactLongitude = Number(longitudeInput.value);
            if (!Number.isFinite(exactLatitude) || exactLatitude < -90 || exactLatitude > 90
              || !Number.isFinite(exactLongitude) || exactLongitude < -180 || exactLongitude > 180) {
              errorElement.textContent = 'Enter latitude -90 to 90 and longitude -180 to 180.';
              verifyButton.disabled = false;
              verifyButton.textContent = 'Save exact point';
              return;
            }
            try {
              await verifyTeacher(teacher, marker, {
                latitude: exactLatitude,
                longitude: exactLongitude,
                matched_address: 'Manually entered coordinates'
              });
            } catch (error) {
              verifyButton.disabled = false;
              verifyButton.textContent = 'Try again';
              errorElement.textContent = error.message;
              console.error('Error verifying location:', error);
            }
          };
        });

        teacherMarkers.addLayer(marker);
        bounds.push([latitude, longitude]);
      });

      if (bounds.length > 0) {
        map.fitBounds(bounds, { padding: [30, 30] });
      }
      status.getContainer().textContent = `${bounds.length} Normalistas locations mapped`;
      console.log(`Normalistas mapped: ${bounds.length}/${json.data?.length || 0}`);
    } catch (error) {
      status.getContainer().textContent = 'Could not load Normalistas locations';
      console.error('Error fetching Normalistas locations:', error);
    }
  }

  loadTeacherMarkers();
});