/**
 * EFRS – Emergency Family Rescue System
 * app.js v2.0 – Complete Application Logic
 *
 * Architecture:
 *  ─ State object (single source of truth)
 *  ─ Screen navigation with CSS transitions
 *  ─ localStorage persistence
 *  ─ Offline detection + pending-action queue
 *  ─ Real QR generation (qrserver.com API)
 *  ─ Scan simulation → Mark as Found → dashboard → notification
 *  ─ Animated live-tracking map
 *  ─ SOS alert system
 */

'use strict';

/* ═══════════════════════════════════════
   STATE
═══════════════════════════════════════ */
const State = {
    headName:       '',
    contact:        '',
    address:        '',
    emergencyCode:  '',
    photoData:      null,       // base64 or null
    members:        [],         // [{ id, name, age, relation, status }]
    location:       '',
    registeredAt:   null,       // ISO string
    notifications:  [],
    unreadCount:    0,
    scannedMember:  null,
    pendingActions: [],
    sosSent:        false,
    coords:         null,       // { lat, lng, accuracy } from geolocation
};

/* ═══════════════════════════════════════
   INIT
═══════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
    setupOffline();
    setupPhotoUpload();
    setupRegForm();
    setupMembersForm();
    setupLocationCards();
    setupScreenObservers();
    loadState();

    setTimeout(() => {
        if (State.headName && State.members.length > 0) {
            renderDashboard();
            renderQRCodes();
            renderProfile();
            updateMapLabels();
            navToNav('screen-home', 'nav-home');
        } else {
            navTo('screen-registration');
        }
    }, 2700);

    startLiveTracking();
});

/* ═══════════════════════════════════════
   PERSISTENCE
═══════════════════════════════════════ */
function saveState() {
    try {
        const data = {
            headName:      State.headName,
            contact:       State.contact,
            address:       State.address,
            emergencyCode: State.emergencyCode,
            photoData:     State.photoData || '',
            members:       State.members,
            location:      State.location,
            registeredAt:  State.registeredAt,
            notifications: State.notifications,
            unreadCount:   State.unreadCount,
            pendingActions:State.pendingActions,
            sosSent:       State.sosSent,
        };
        localStorage.setItem('efrs_v2', JSON.stringify(data));
    } catch(e) {
        console.warn('EFRS: localStorage save failed', e);
    }
}

function loadState() {
    try {
        const raw = localStorage.getItem('efrs_v2');
        if (!raw) return;
        const data = JSON.parse(raw);
        Object.assign(State, data);
        if (!State.photoData) State.photoData = null;

        // Restore form fields
        setVal('reg-name',      State.headName);
        setVal('reg-contact',   State.contact);
        setVal('reg-address',   State.address);
        setVal('reg-emergency', State.emergencyCode);
        if (State.members.length) setVal('reg-count', State.members.length);

        // Restore photo preview
        if (State.photoData) updatePhotoPreview(State.photoData);

        updateBadge();
    } catch(e) {
        console.warn('EFRS: localStorage load failed', e);
    }
}

/* ═══════════════════════════════════════
   NAVIGATION
═══════════════════════════════════════ */
function navTo(screenId) {
    const current = document.querySelector('.screen.active');
    const next    = document.getElementById(screenId);
    if (!next || (current && current.id === screenId)) return;

    if (current) {
        current.classList.add('exit');
        current.classList.remove('active');
        setTimeout(() => current.classList.remove('exit'), 400);
    }
    next.classList.add('active');
}

function navToNav(screenId, navId) {
    navTo(screenId);
    document.querySelectorAll('.bottom-nav .nav-item')
            .forEach(b => b.classList.remove('active'));
    const btn = document.getElementById(navId);
    if (btn) btn.classList.add('active');
}

/* ═══════════════════════════════════════
   SCREEN OBSERVERS
═══════════════════════════════════════ */
function setupScreenObservers() {
    function watch(id, cb) {
        const el = document.getElementById(id);
        if (!el) return;
        new MutationObserver(() => {
            if (el.classList.contains('active')) cb();
        }).observe(el, { attributes: true, attributeFilter: ['class'] });
    }

    watch('screen-home',          () => renderDashboard());
    watch('screen-profile',       () => renderProfile());
    watch('screen-map',           () => updateMapLabels());
    watch('screen-notifications', () => renderNotifications());
    watch('screen-qr',            () => {
        renderQRCodes();
        const total = State.members.length + 1;
        setText('qr-header-sub', `${total} member${total !== 1 ? 's' : ''} · Swipe`);
    });
    watch('screen-members', () => {
        const c = State.members.length || parseInt(getVal('reg-count'), 10) || 0;
        setText('members-header-sub', `${c} dependent${c !== 1 ? 's' : ''}`);
    });
}

/* ═══════════════════════════════════════
   MODALS
═══════════════════════════════════════ */
function showModal(id) {
    const m = document.getElementById(id);
    if (m) { m.classList.remove('hidden'); }
}
function hideModal(id) {
    const m = document.getElementById(id);
    if (m) m.classList.add('hidden');
}

/* ═══════════════════════════════════════
   OFFLINE DETECTION
═══════════════════════════════════════ */
function setupOffline() {
    const banner = document.getElementById('offline-banner');
    if (!banner) return;

    function update() {
        if (!navigator.onLine) {
            banner.classList.remove('hidden');
        } else {
            banner.classList.add('hidden');
            if (State.pendingActions.length > 0) flushPendingActions();
        }
    }

    window.addEventListener('online',  update);
    window.addEventListener('offline', update);
    update();
}

function queueAction(action, data) {
    State.pendingActions.push({ action, data, ts: Date.now() });
    saveState();
}

function flushPendingActions() {
    const count = State.pendingActions.length;
    State.pendingActions = [];
    saveState();
    addNotification({
        type: 'info', icon: 'ph-cloud-arrow-up',
        title: 'Sync Complete',
        body: `${count} pending action${count !== 1 ? 's' : ''} synced to server.`,
    });
}

/* ═══════════════════════════════════════
   PHOTO UPLOAD
═══════════════════════════════════════ */
function setupPhotoUpload() {
    const input = document.getElementById('photo-input');
    if (!input) return;
    input.addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = evt => {
            State.photoData = evt.target.result;
            updatePhotoPreview(State.photoData);
        };
        reader.readAsDataURL(file);
    });
}

function updatePhotoPreview(src) {
    const ring = document.getElementById('photo-preview');
    if (!ring) return;
    ring.innerHTML = '';
    const img = document.createElement('img');
    img.src = src;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%';
    ring.appendChild(img);
    ring.onclick = () => document.getElementById('photo-input').click();
}

/* ═══════════════════════════════════════
   REGISTRATION FORM
═══════════════════════════════════════ */
function setupRegForm() {
    const form = document.getElementById('reg-form');
    if (!form) return;

    form.addEventListener('submit', e => {
        e.preventDefault();
        const name    = getVal('reg-name').trim();
        const contact = getVal('reg-contact').trim();
        const count   = parseInt(getVal('reg-count'), 10);

        clearErr('err-name');
        clearErr('err-contact');
        clearErr('err-count');

        let ok = true;
        if (!name)                                { setErr('err-name', 'Family head name is required.'); ok = false; }
        if (!contact)                             { setErr('err-contact', 'Contact number is required.'); ok = false; }
        if (!count || count < 1 || count > 20)   { setErr('err-count', 'Enter 1–20 dependents.'); ok = false; }
        if (!ok) return;

        State.headName      = name;
        State.contact       = contact;
        State.address       = getVal('reg-address').trim();
        State.emergencyCode = getVal('reg-emergency').trim();
        if (!State.registeredAt) State.registeredAt = new Date().toISOString();
        saveState();

        buildMembersForm(count);
        navTo('screen-members');
    });
}

/* ═══════════════════════════════════════
   MEMBERS FORM
═══════════════════════════════════════ */
function buildMembersForm(count) {
    const container = document.getElementById('members-inputs');
    if (!container) return;
    container.innerHTML = '';

    for (let i = 0; i < count; i++) {
        const isLast   = (i === count - 1);
        const existing = State.members[i] || {};

        const block = document.createElement('div');
        block.className = 'member-block';

        // Header
        const header = document.createElement('div');
        header.className = 'member-block-header';

        const badge = document.createElement('div');
        badge.className = 'member-num-badge';
        badge.textContent = i + 1;

        const title = document.createElement('div');
        title.className = 'member-block-title';
        title.textContent = `Dependent ${i + 1}`;

        header.appendChild(badge);
        header.appendChild(title);

        if (isLast) {
            const tag = document.createElement('span');
            tag.className = 'member-missing-tag';
            tag.textContent = '⚠ Sim: Missing';
            header.appendChild(tag);
        }
        block.appendChild(header);

        // Name
        const nameGroup = buildInput('Name', 'text', `m-name-${i}`, 'e.g. Meera Sharma', 'ph ph-user-circle');
        if (existing.name) nameGroup.querySelector('input').value = existing.name;
        block.appendChild(nameGroup);

        // Age + Relation
        const row = document.createElement('div');
        row.className = 'member-field-row';

        const ageGroup = buildInput('Age', 'number', `m-age-${i}`, 'Age', 'ph ph-calendar');
        ageGroup.style.flex = '1';
        if (existing.age) ageGroup.querySelector('input').value = existing.age;
        row.appendChild(ageGroup);

        const relGroup = buildInput('Relation', 'text', `m-rel-${i}`, 'e.g. Daughter', 'ph ph-heart');
        relGroup.style.flex = '2';
        if (existing.relation) relGroup.querySelector('input').value = existing.relation;
        row.appendChild(relGroup);

        block.appendChild(row);
        container.appendChild(block);
    }
}

function buildInput(labelText, type, id, placeholder, iconClass) {
    const group = document.createElement('div');
    group.className = 'input-group';

    const label = document.createElement('label');
    label.textContent = labelText;
    label.setAttribute('for', id);

    const wrap = document.createElement('div');
    wrap.className = 'input-wrap';

    const icon  = document.createElement('i');
    icon.className = iconClass;

    const input = document.createElement('input');
    input.type = type;
    input.id   = id;
    input.placeholder = placeholder;
    if (type === 'number') { input.min = '0'; input.max = '120'; }

    wrap.appendChild(icon);
    wrap.appendChild(input);
    group.appendChild(label);
    group.appendChild(wrap);
    return group;
}

function setupMembersForm() {
    const form = document.getElementById('members-form');
    if (!form) return;
    form.addEventListener('submit', e => { e.preventDefault(); submitMembers(); });
}

function submitMembers() {
    const nameInputs = document.querySelectorAll('[id^="m-name-"]');
    if (!nameInputs.length) {
        navTo('screen-registration');
        return;
    }

    const newMembers = [];
    let valid = true;

    nameInputs.forEach((nameEl, i) => {
        const name     = nameEl.value.trim();
        const age      = document.getElementById(`m-age-${i}`)?.value.trim();
        const relation = document.getElementById(`m-rel-${i}`)?.value.trim();
        const block    = nameEl.closest('.member-block');

        if (!name || !age || !relation) {
            valid = false;
            if (block) block.classList.add('error');
            return;
        }
        if (block) block.classList.remove('error');

        const isLast     = (i === nameInputs.length - 1);
        const isSearching= (i === nameInputs.length - 2 && nameInputs.length > 2);
        const status     = isLast ? 'missing' : isSearching ? 'searching' : 'safe';

        newMembers.push({
            id:       `EFRS-M${String(i + 2).padStart(3, '0')}`,
            name, age, relation, status,
        });
    });

    if (!valid) return;

    State.members = newMembers;
    saveState();
    navTo('screen-location');
}

/* ═══════════════════════════════════════
   LOCATION
═══════════════════════════════════════ */
function setupLocationCards() {
    const cards = document.querySelectorAll('.location-card');
    cards.forEach(card => {
        card.addEventListener('click', () => {
            cards.forEach(c => c.classList.remove('selected'));
            card.classList.add('selected');
            setVal('custom-loc', '');
        });
    });

    const custom = document.getElementById('custom-loc');
    if (custom) {
        custom.addEventListener('input', () => {
            if (custom.value.trim()) {
                cards.forEach(c => c.classList.remove('selected'));
            }
        });
    }
}

/* ═══════════════════════════════════════
   GEOLOCATION
═══════════════════════════════════════ */
function captureLocation(onDone) {
    if (!navigator.geolocation) { onDone(); return; }
    navigator.geolocation.getCurrentPosition(
        pos => {
            State.coords = {
                lat:      parseFloat(pos.coords.latitude.toFixed(6)),
                lng:      parseFloat(pos.coords.longitude.toFixed(6)),
                accuracy: Math.round(pos.coords.accuracy),
                capturedAt: new Date().toISOString(),
            };
            saveState();
            onDone();
        },
        () => { State.coords = null; onDone(); },
        { timeout: 5000, maximumAge: 60000, enableHighAccuracy: true }
    );
}

function submitLocation() {
    const custom   = document.getElementById('custom-loc')?.value.trim();
    const selected = document.querySelector('.location-card.selected');
    const btn      = document.getElementById('loc-submit-btn');

    if (!custom && !selected) {
        shakeEl(document.querySelector('.location-grid'));
        return;
    }

    State.location = custom || selected.getAttribute('data-loc');
    saveState();

    // Seed notifications on first registration
    if (!State.notifications.find(n => n.title === 'Family Registered')) {
        addNotification({
            type: 'success', icon: 'ph-shield-check',
            title: 'Family Registered',
            body: `${State.headName}'s family profile is now active. ${State.members.length + 1} QR codes generated.`,
        });
        const affected = State.members.filter(m => m.status === 'missing' || m.status === 'searching');
        if (affected.length) {
            addNotification({
                type: 'danger', icon: 'ph-warning-circle',
                title: '⚠ Missing Member Alert',
                body: `${affected.map(m => m.name).join(', ')} could not be located. Rescue teams notified.`,
            });
        }
    }

    if (btn) {
        btn.innerHTML = '<i class="ph ph-spinner"></i> Locating…';
        btn.disabled = true;
        captureLocation(() => {
            btn.innerHTML = '<i class="ph ph-spinner"></i> Generating…';
            setTimeout(() => {
                btn.innerHTML = '<i class="ph ph-qr-code"></i> Generate QR Codes';
                btn.disabled = false;
                renderQRCodes();
                navTo('screen-qr');
            }, 600);
        });
    } else {
        captureLocation(() => {
            renderQRCodes();
            navTo('screen-qr');
        });
    }
}

/* ═══════════════════════════════════════
   QR CODES
═══════════════════════════════════════ */
let currentQR = 0;
let allQRPeople = [];

function renderQRCodes() {
    const carousel = document.getElementById('qr-carousel');
    const dotsEl   = document.getElementById('qr-dots');
    if (!carousel || !dotsEl) return;

    carousel.innerHTML = '';
    dotsEl.innerHTML   = '';
    currentQR = 0;

    // Individual people list (head + members)
    allQRPeople = [
        {
            id:       'EFRS-HEAD',
            name:     State.headName || 'Family Head',
            relation: 'Family Head',
            age:      '—',
            status:   'safe',
        },
        ...State.members,
    ];

    /* ── 0: FAMILY AGGREGATE (GROUP) QR CARD ── */
    const groupPayload = JSON.stringify({
        type:       'FAMILY_GROUP',
        familyId:   `EFRS-FAM-${State.registeredAt ? new Date(State.registeredAt).getTime() : Date.now()}`,
        family:     State.headName,
        contact:    State.contact,
        address:    State.address || '—',
        meetingPoint: State.location,
        registered: State.registeredAt || new Date().toISOString(),
        coords:     State.coords || null,
        members:    allQRPeople.map(p => ({
            id:       p.id,
            name:     p.name,
            relation: p.relation,
            age:      p.age,
            status:   p.status,
        })),
    });

    const groupCard = document.createElement('div');
    groupCard.className = 'qr-card qr-card--family glass-card active';

    // Crown icon + title
    const groupTitle = document.createElement('div');
    groupTitle.className = 'qr-family-title';
    groupTitle.innerHTML = `
        <div class="qr-family-icon"><i class="ph-fill ph-users-three"></i></div>
        <div>
            <h3>${State.headName || 'Family'} Pass</h3>
            <span class="qr-family-subtitle">All ${allQRPeople.length} member${allQRPeople.length !== 1 ? 's' : ''} · Single scan</span>
        </div>`;

    // Member chips row
    const chipsRow = document.createElement('div');
    chipsRow.className = 'qr-family-chips';
    allQRPeople.slice(0, 5).forEach(p => {
        const chip = document.createElement('span');
        chip.className = `qr-family-chip status-${p.status}`;
        chip.textContent = p.name.split(' ')[0];
        chipsRow.appendChild(chip);
    });
    if (allQRPeople.length > 5) {
        const more = document.createElement('span');
        more.className = 'qr-family-chip';
        more.textContent = `+${allQRPeople.length - 5}`;
        chipsRow.appendChild(more);
    }

    // QR image
    const groupImgWrap = document.createElement('div');
    groupImgWrap.className = 'qr-img-wrap qr-img-wrap--family';
    const groupImg = document.createElement('img');
    groupImg.alt = 'Family Group QR';
    groupImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=440x440&data=${encodeURIComponent(groupPayload)}&margin=10&format=png&color=000000&bgcolor=FFFFFF`;
    groupImg.onerror = () => {
        groupImgWrap.innerHTML = '<span style="color:#64748b;font-size:.78rem;text-align:center;padding:8px">QR unavailable offline.<br>Data stored locally.</span>';
    };
    groupImgWrap.appendChild(groupImg);

    // Footer info
    const groupFooter = document.createElement('div');
    groupFooter.className = 'qr-family-footer';
    groupFooter.innerHTML = `
        <i class="ph ph-map-pin"></i>
        <span>${State.location || 'No meeting point'}</span>`;

    const groupId = document.createElement('p');
    groupId.className   = 'qr-id';
    groupId.textContent = `ID: EFRS-FAM · ${State.contact || '—'}`;

    // GPS chip on family group card
    const groupLocChip = document.createElement('div');
    groupLocChip.className = 'qr-loc-chip';
    if (State.coords) {
        const a = document.createElement('a');
        a.href   = `https://maps.google.com/?q=${State.coords.lat},${State.coords.lng}`;
        a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.innerHTML = `<i class="ph ph-map-pin"></i> <span>${State.coords.lat}, ${State.coords.lng}</span> <i class="ph ph-arrow-square-out" style="font-size:.8rem"></i>`;
        groupLocChip.appendChild(a);
    } else {
        groupLocChip.innerHTML = `<i class="ph ph-map-pin"></i> <span>${State.location || 'No location set'}</span>`;
    }

    groupCard.append(groupTitle, chipsRow, groupImgWrap, groupFooter, groupId, groupLocChip);
    carousel.appendChild(groupCard);

    // Group dot
    const groupDot = document.createElement('button');
    groupDot.className = 'qr-dot qr-dot--family active';
    groupDot.setAttribute('aria-label', 'Family Group QR');
    groupDot.addEventListener('click', () => switchQR(0));
    dotsEl.appendChild(groupDot);

    /* ── 1…N: INDIVIDUAL QR CARDS ── */
    allQRPeople.forEach((person, idx) => {
        const mapsLink = State.coords
            ? `https://maps.google.com/?q=${State.coords.lat},${State.coords.lng}`
            : null;

        const payload = JSON.stringify({
            id:          person.id,
            name:        person.name,
            family:      State.headName,
            meetingPoint: State.location,
            relation:    person.relation,
            contact:     State.contact,
            age:         person.age,
            coords:      State.coords || null,
            mapsLink:    mapsLink,
        });

        // Card
        const card = document.createElement('div');
        card.className = 'qr-card glass-card';

        // Name
        const h3 = document.createElement('h3');
        h3.textContent = person.name;

        // Relation tag
        const relTag = document.createElement('span');
        relTag.className   = 'qr-relation-tag';
        relTag.textContent = person.relation;

        // Status badge
        const badge = document.createElement('span');
        badge.className   = `status-badge ${person.status}`;
        badge.textContent = capitalise(person.status);

        // QR image
        const imgWrap = document.createElement('div');
        imgWrap.className = 'qr-img-wrap';
        const img = document.createElement('img');
        img.alt   = `QR – ${person.name}`;
        img.src   = `https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(payload)}&margin=10&format=png&color=000000&bgcolor=FFFFFF`;
        img.onerror = () => {
            imgWrap.innerHTML = '<span style="color:#64748b;font-size:.78rem;text-align:center;padding:8px">QR unavailable offline.<br>Data stored locally.</span>';
        };
        imgWrap.appendChild(img);

        // ID
        const idEl = document.createElement('p');
        idEl.className   = 'qr-id';
        idEl.textContent = `ID: ${person.id}`;

        // Location chip (visible on card)
        const locChip = document.createElement('div');
        locChip.className = 'qr-loc-chip';
        if (State.coords) {
            const a = document.createElement('a');
            a.href   = `https://maps.google.com/?q=${State.coords.lat},${State.coords.lng}`;
            a.target = '_blank';
            a.rel    = 'noopener noreferrer';
            a.innerHTML = `<i class="ph ph-map-pin"></i> <span>${State.coords.lat}, ${State.coords.lng}</span> <i class="ph ph-arrow-square-out" style="font-size:.8rem"></i>`;
            locChip.appendChild(a);
        } else {
            locChip.innerHTML = `<i class="ph ph-map-pin"></i> <span>${State.location || 'No location set'}</span>`;
        }

        card.append(h3, relTag, badge, imgWrap, idEl, locChip);
        carousel.appendChild(card);

        // Dot
        const dot = document.createElement('button');
        dot.className = 'qr-dot';
        dot.setAttribute('aria-label', `View QR for ${person.name}`);
        dot.addEventListener('click', () => switchQR(idx + 1)); // +1 because group card is idx 0
        dotsEl.appendChild(dot);
    });

    updateQRCounter();
}

function switchQR(index) {
    const cards = document.querySelectorAll('.qr-card');
    const dots  = document.querySelectorAll('.qr-dot');
    if (index < 0 || index >= cards.length) return;

    cards[currentQR]?.classList.remove('active');
    dots[currentQR]?.classList.remove('active');
    currentQR = index;
    cards[currentQR]?.classList.add('active');
    dots[currentQR]?.classList.add('active');
    updateQRCounter();
}

function updateQRCounter() {
    const total = document.querySelectorAll('.qr-card').length;
    setText('qr-counter', `${currentQR + 1} / ${total}`);
}

/* ═══════════════════════════════════════
   RESCUE TEAM PORTAL
═══════════════════════════════════════ */
function showRescuePortal() {
    // Header
    setText('rp-family-name', `${State.headName || 'Family'} — Rescue View`);
    setText('rp-family-id',   `ID: EFRS-FAM · Registered ${State.registeredAt
        ? new Date(State.registeredAt).toLocaleDateString('en-IN', { day:'numeric', month:'short', year:'numeric' })
        : '—'}`);

    // GPS
    const gpsEl = document.getElementById('rp-gps');
    if (gpsEl) {
        if (State.coords) {
            const mapsUrl = `https://maps.google.com/?q=${State.coords.lat},${State.coords.lng}`;
            gpsEl.innerHTML = `
                <a class="rescue-gps-link" href="${mapsUrl}" target="_blank" rel="noopener noreferrer">
                    <i class="ph-fill ph-map-trifold"></i>
                    <div>
                        <strong>${State.coords.lat}, ${State.coords.lng}</strong>
                        <span>±${State.coords.accuracy}m accuracy · Tap to open Maps</span>
                    </div>
                    <i class="ph ph-arrow-square-out rescue-ext-icon"></i>
                </a>`;
        } else {
            gpsEl.innerHTML = '<span class="text-muted text-sm">GPS not captured — location permission was denied or unavailable.</span>';
        }
    }

    // Meeting point
    setText('rp-meeting', State.location || '—');

    // Contact
    setText('rp-contact', State.contact || '—');

    // Members list
    const membersEl = document.getElementById('rp-members');
    if (membersEl) {
        membersEl.innerHTML = '';
        const all = [
            { name: State.headName, relation: 'Family Head', age: '—', status: 'safe' },
            ...State.members,
        ];
        all.forEach(m => {
            const row = document.createElement('div');
            row.className = 'rescue-member-row';
            row.innerHTML = `
                <div class="rescue-member-av">${getInitials(m.name)}</div>
                <div class="rescue-member-info">
                    <strong>${m.name}</strong>
                    <span>${m.relation}${m.age && m.age !== '—' ? ' · ' + m.age + ' yrs' : ''}</span>
                </div>
                <span class="status-badge ${m.status}">${capitalise(m.status)}</span>`;
            membersEl.appendChild(row);
        });
    }

    showModal('modal-rescue');
}

/* ═══════════════════════════════════════
   DASHBOARD
═══════════════════════════════════════ */
function renderDashboard() {
    // Header
    setText('dash-family-name', `${State.headName || 'Family'}`);
    const locEl = document.getElementById('dash-location');
    if (locEl) locEl.innerHTML = `<i class="ph ph-map-pin" style="font-size:.85rem;color:var(--red)"></i> ${State.location || 'No meeting point set'}`;

    setText('dash-updated', `Updated ${timeAgo(new Date())}`);

    // Avatar
    const av = document.getElementById('dash-avatar');
    if (av) {
        av.innerHTML = '';
        if (State.photoData) {
            const img = document.createElement('img');
            img.src = State.photoData;
            av.appendChild(img);
        } else {
            av.textContent = getInitials(State.headName);
        }
    }

    // Stats
    const all     = State.members;
    const safe    = all.filter(m => m.status === 'safe' || m.status === 'found').length + 1;
    const missing = all.filter(m => m.status === 'missing' || m.status === 'searching').length;
    const total   = all.length + 1;

    animateCount('stat-total',   total);
    animateCount('stat-safe',    safe);
    animateCount('stat-missing', missing);

    // Status pill
    const pill     = document.getElementById('status-pill');
    const pillText = document.getElementById('status-pill-text');
    if (pill && pillText) {
        if (missing > 0) {
            pill.className = 'status-pill danger';
            pillText.textContent = `${missing} Member${missing > 1 ? 's' : ''} Missing`;
        } else {
            pill.className = 'status-pill';
            pillText.textContent = 'All Members Safe';
        }
    }

    // Alert banner
    const alertEl   = document.getElementById('dash-alert');
    const alertText = document.getElementById('dash-alert-text');
    if (alertEl) {
        if (missing > 0) {
            alertEl.classList.remove('hidden');
            if (alertText) {
                const names = all.filter(m => m.status === 'missing' || m.status === 'searching').map(m => m.name).join(', ');
                alertText.textContent = `${names} — rescue teams have been notified.`;
            }
        } else {
            alertEl.classList.add('hidden');
        }
    }

    // Members list
    const membersEl = document.getElementById('dash-members');
    if (membersEl) {
        membersEl.innerHTML = '';

        // Head
        const headCard = createMemberCard({
            name: State.headName, relation: 'Family Head',
            age: '—', status: 'safe', photo: State.photoData,
        }, 0);
        membersEl.appendChild(headCard);

        State.members.forEach((m, i) => membersEl.appendChild(createMemberCard(m, i + 1)));
    }
}

function createMemberCard(member, delay = 0) {
    const card = document.createElement('div');
    card.className = 'member-row-card';
    card.style.animationDelay = `${delay * 0.06}s`;

    const av = document.createElement('div');
    av.className = 'member-avatar';
    if (member.photo) {
        const img = document.createElement('img');
        img.src = member.photo;
        av.appendChild(img);
    } else {
        av.textContent = getInitials(member.name);
        // Color by status
        if (member.status === 'missing') av.style.background = 'linear-gradient(135deg,#ef4444,#f97316)';
        if (member.status === 'searching') av.style.background = 'linear-gradient(135deg,#f59e0b,#eab308)';
    }

    const info = document.createElement('div');
    info.className = 'member-info';
    const h5 = document.createElement('h5');
    h5.textContent = member.name;
    const p = document.createElement('p');
    p.textContent = `${member.relation}${member.age && member.age !== '—' ? ` · ${member.age} yrs` : ''}`;
    info.appendChild(h5);
    info.appendChild(p);

    const badge = document.createElement('span');
    badge.className   = `status-badge ${member.status}`;
    badge.textContent = capitalise(member.status);

    card.append(av, info, badge);
    return card;
}

function animateCount(id, target) {
    const el = document.getElementById(id);
    if (!el) return;
    const current = parseInt(el.textContent, 10) || 0;
    if (current === target) { el.textContent = target; return; }
    let val = 0;
    const step  = Math.max(1, Math.ceil(target / 14));
    const timer = setInterval(() => {
        val = Math.min(val + step, target);
        el.textContent = val;
        if (val >= target) clearInterval(timer);
    }, 35);
}

/* ═══════════════════════════════════════
   SCAN SIMULATION
═══════════════════════════════════════ */
function startScan() {
    const frame   = document.getElementById('scanner-frame');
    const loading = document.getElementById('scanner-loading');
    const hint    = document.getElementById('scan-hint');
    const btn     = document.getElementById('btn-simulate-scan');

    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ph ph-spinner"></i> Scanning…'; }
    if (frame) frame.style.opacity = '0.35';
    if (loading) loading.classList.remove('hidden');
    if (hint) hint.textContent = 'Reading QR payload…';

    setTimeout(() => {
        if (frame) frame.style.opacity = '1';
        if (loading) loading.classList.add('hidden');
        if (hint) hint.textContent = 'Point camera at a family member\'s QR code';
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ph ph-scan"></i> Simulate Rescue Scan'; }

        if (!State.members.length) {
            addNotification({ type:'danger', icon:'ph-warning-circle', title:'No Members', body:'Please register your family first.' });
            navTo('screen-registration');
            return;
        }

        const target = State.members.find(m => m.status === 'missing' || m.status === 'searching')
                    || State.members[State.members.length - 1];

        State.scannedMember = target;
        renderFoundScreen(target);
        navTo('screen-found');
    }, 2400);
}

function renderFoundScreen(member) {
    setText('found-name',     member.name);
    setText('found-relation', member.relation);
    setText('found-age',      `${member.age} yrs`);
    setText('found-family',   `${State.headName}'s Family`);
    setText('found-location', State.location || '—');
    setText('found-contact',  State.contact  || '—');

    const badge = document.getElementById('found-status-badge');
    if (badge) {
        badge.className   = `status-badge ${member.status}`;
        badge.textContent = capitalise(member.status);
    }

    const av = document.getElementById('found-avatar');
    if (av) {
        av.innerHTML = '';
        if (member.status === 'missing') av.style.background = 'linear-gradient(135deg,#ef4444,#f97316)';
        else av.style.background = '';
        av.textContent = getInitials(member.name);
    }

    const markBtn = document.getElementById('btn-mark-found');
    if (markBtn) {
        markBtn.style.display = (member.status === 'found') ? 'none' : 'flex';
    }
}

function markFound() {
    const member = State.scannedMember;
    if (!member) return;

    member.status = 'found';
    if (!navigator.onLine) queueAction('markFound', { memberId: member.id });
    saveState();

    // Update badge on found screen
    const badge = document.getElementById('found-status-badge');
    if (badge) { badge.className = 'status-badge found'; badge.textContent = 'Found'; }

    const av = document.getElementById('found-avatar');
    if (av) av.style.background = '';

    const btn = document.getElementById('btn-mark-found');
    if (btn) btn.style.display = 'none';

    addNotification({
        type: 'success', icon: 'ph-check-circle',
        title: '✓ Member Reunited!',
        body: `${member.name} has been identified and reunited with the family.`,
    });

    renderDashboard();
    updateMapLabels();
    showModal('modal-alert');
}

/* ═══════════════════════════════════════
   SOS ALERT
═══════════════════════════════════════ */
function sendSOS() {
    hideModal('modal-sos');
    State.sosSent = true;
    saveState();

    addNotification({
        type: 'danger', icon: 'ph-siren',
        title: '🚨 SOS Alert Sent',
        body: `Distress signal broadcast from ${State.headName || 'your family'}'s location to all nearby rescue teams.`,
    });

    // Flash status
    const pill     = document.getElementById('status-pill');
    const pillText = document.getElementById('status-pill-text');
    if (pill && pillText) {
        pill.className   = 'status-pill danger';
        pillText.textContent = 'SOS Sent – Help Dispatched';
    }

    // Show toast
    showToast('🚨 SOS Alert Broadcast!', 'danger');
}

/* ═══════════════════════════════════════
   NOTIFICATIONS
═══════════════════════════════════════ */
function addNotification({ type, icon, title, body }) {
    const now  = new Date();
    const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    State.notifications.unshift({ id: now.getTime(), type, icon, title, body, time, unread: true });
    State.unreadCount += 1;
    updateBadge();
    saveState();

    if (document.getElementById('screen-notifications')?.classList.contains('active')) {
        renderNotifications();
    }
}

function updateBadge() {
    const badge = document.getElementById('notif-badge');
    if (!badge) return;
    if (State.unreadCount > 0) {
        badge.classList.remove('hidden');
        badge.textContent = State.unreadCount > 9 ? '9+' : String(State.unreadCount);
    } else {
        badge.classList.add('hidden');
    }
}

function renderNotifications() {
    const list = document.getElementById('notif-list');
    if (!list) return;

    // Mark all read
    State.notifications.forEach(n => n.unread = false);
    State.unreadCount = 0;
    updateBadge();
    saveState();

    const sub = document.getElementById('notif-count-sub');
    if (sub) setText('notif-count-sub', `${State.notifications.length} notification${State.notifications.length !== 1 ? 's' : ''}`);

    list.innerHTML = '';

    if (!State.notifications.length) {
        list.innerHTML = `
            <div class="empty-state" id="notif-empty">
                <div class="empty-icon"><i class="ph ph-bell-slash"></i></div>
                <h4>All Clear</h4>
                <p>No notifications yet. They'll appear here when something happens.</p>
            </div>`;
        return;
    }

    State.notifications.forEach((notif, idx) => {
        const item = document.createElement('div');
        item.className = `notif-item${notif.unread ? ' unread' : ''}`;
        item.style.animationDelay = `${idx * 0.055}s`;

        item.innerHTML = `
            <div class="notif-icon-wrap ${notif.type}">
                <i class="ph-fill ${notif.icon}"></i>
            </div>
            <div class="notif-content">
                <h4>${notif.title}</h4>
                <p>${notif.body}</p>
                <span class="notif-time">${notif.time}</span>
            </div>`;
        list.appendChild(item);
    });
}

function clearNotifications() {
    State.notifications = [];
    State.unreadCount   = 0;
    updateBadge();
    saveState();
    renderNotifications();
}

/* ═══════════════════════════════════════
   PROFILE
═══════════════════════════════════════ */
function renderProfile() {
    setText('profile-name', State.headName || '—');
    setText('p-family',   `${State.headName}'s Family`);
    setText('p-contact',   State.contact  || '—');
    setText('p-location',  State.location || '—');
    setText('p-total',     String(State.members.length + 1));
    setText('p-date',      State.registeredAt
        ? new Date(State.registeredAt).toLocaleDateString('en-IN', { day:'numeric', month:'short', year:'numeric' })
        : '—');

    const av = document.getElementById('profile-avatar');
    if (av) {
        av.innerHTML = '';
        if (State.photoData) {
            const img = document.createElement('img');
            img.src = State.photoData;
            av.appendChild(img);
        } else {
            av.textContent = getInitials(State.headName);
        }
    }

    const missing = State.members.filter(m => m.status === 'missing' || m.status === 'searching').length;
    const tag = document.getElementById('profile-status-tag');
    if (tag) {
        if (missing > 0) {
            tag.className   = 'tag';
            tag.style.background = 'var(--red-dim)';
            tag.style.color      = 'var(--red)';
            tag.style.border     = '1px solid var(--red-mid)';
            tag.textContent = `${missing} Missing`;
        } else {
            tag.className   = 'tag green-tag';
            tag.style.cssText = '';
            tag.textContent = 'Active Profile';
        }
    }
}

/* ═══════════════════════════════════════
   LIVE MAP
═══════════════════════════════════════ */
function updateMapLabels() {
    const short = State.location ? State.location.split(',')[0] : 'Camp';
    setText('map-location-label', short);
    setText('map-meeting-label',  State.location || '—');

    const missing = State.members.find(m => m.status === 'missing' || m.status === 'searching');
    if (missing) {
        setText('map-missing-name',      `${missing.name} (Missing)`);
        setText('map-missing-pin-label', missing.name);
    } else {
        setText('map-missing-name', 'All members located');
    }

    const pin = document.getElementById('missing-pin');
    if (pin) pin.style.display = missing ? '' : 'none';
}

function refreshMap() {
    const icon = document.getElementById('map-refresh-icon');
    if (icon) {
        icon.style.animation = 'spin .6s linear 1';
        setTimeout(() => { icon.style.animation = ''; }, 700);
    }
    updateMapLabels();
    showToast('Map refreshed', 'info');
}

function startLiveTracking() {
    const dot = document.getElementById('rescue-dot');
    if (!dot) return;

    let cTop = 38, cLeft = 28;
    dot.style.top  = `${cTop}%`;
    dot.style.left = `${cLeft}%`;

    setInterval(() => {
        cTop  = clamp(30 + (Math.random() - 0.5) * 22, 10, 78);
        cLeft = clamp(33 + (Math.random() - 0.5) * 22, 10, 78);
        dot.style.top  = `${cTop}%`;
        dot.style.left = `${cLeft}%`;

        const rescueDist  = document.getElementById('map-rescue-dist');
        const missingDist = document.getElementById('map-missing-dist');
        if (rescueDist) rescueDist.textContent = `~${Math.floor(Math.random() * 500) + 50}m away`;
        if (missingDist) missingDist.textContent = `~${(Math.random() * 2 + 0.2).toFixed(1)}km`;
    }, 3500);
}

/* ═══════════════════════════════════════
   TOAST NOTIFICATION
═══════════════════════════════════════ */
function showToast(message, type = 'info') {
    const existing = document.getElementById('efrs-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'efrs-toast';
    const colors = { info:'var(--indigo)', danger:'var(--red)', success:'var(--green)' };
    toast.style.cssText = `
        position:fixed; bottom:110px; left:50%; transform:translateX(-50%) translateY(20px);
        background:rgba(8,15,32,.98); border:1px solid ${colors[type] || colors.info};
        color:#fff; border-radius:9999px; padding:10px 20px;
        font-size:.82rem; font-weight:700; z-index:9999;
        box-shadow:0 8px 24px rgba(0,0,0,.5);
        opacity:0; transition:all .3s cubic-bezier(.16,1,.3,1);
        white-space:nowrap; max-width:90%;
        pointer-events:none;
    `;
    toast.textContent = message;
    document.body.appendChild(toast);

    requestAnimationFrame(() => {
        toast.style.opacity = '1';
        toast.style.transform = 'translateX(-50%) translateY(0)';
    });
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(-50%) translateY(10px)';
        setTimeout(() => toast.remove(), 350);
    }, 2800);
}

/* ═══════════════════════════════════════
   LOGOUT / RESET
═══════════════════════════════════════ */
function confirmLogout() {
    hideModal('modal-logout');
    localStorage.clear();
    Object.assign(State, {
        headName:'', contact:'', address:'', emergencyCode:'',
        photoData:null, members:[], location:'',
        registeredAt:null, notifications:[], unreadCount:0,
        scannedMember:null, pendingActions:[], sosSent:false,
    });
    location.reload();
}

/* ═══════════════════════════════════════
   UTILITY
═══════════════════════════════════════ */
function getInitials(name) {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

function getVal(id) {
    const el = document.getElementById(id);
    return el ? el.value : '';
}

function setVal(id, val) {
    const el = document.getElementById(id);
    if (el && val) el.value = val;
}

function capitalise(str) {
    if (!str) return '';
    return str.charAt(0).toUpperCase() + str.slice(1);
}

function clamp(val, min, max) {
    return Math.min(Math.max(val, min), max);
}

function setErr(id, msg) {
    const el = document.getElementById(id);
    if (el) el.textContent = msg;
}

function clearErr(id) {
    const el = document.getElementById(id);
    if (el) el.textContent = '';
}

function shakeEl(el) {
    if (!el) return;
    el.style.animation = 'none';
    el.style.transition = 'transform .07s ease';
    let count = 0;
    const interval = setInterval(() => {
        el.style.transform = count % 2 === 0 ? 'translateX(6px)' : 'translateX(-6px)';
        count++;
        if (count > 5) { clearInterval(interval); el.style.transform = ''; }
    }, 70);
}

function timeAgo(date) {
    const secs = Math.floor((Date.now() - date.getTime()) / 1000);
    if (secs < 60) return 'just now';
    if (secs < 3600) return `${Math.floor(secs/60)}m ago`;
    return `${Math.floor(secs/3600)}h ago`;
}
