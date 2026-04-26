/**
 * Sabak PDF Agent — Frontend Logic
 * Handles the 3-step wizard: Upload → Review Topics → Generated Cards
 */

// ── State ──
const state = {
    sessionId: null,
    fileName: null,
    topics: [],
    flashcards: [],
    downloadFile: null,
};

// ── DOM References ──
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const uploadZone = $('#upload-zone');
const fileInput = $('#file-input');
const fileInfo = $('#file-info');
const fileName = $('#file-name');
const fileMeta = $('#file-meta');
const fileRemove = $('#file-remove');

const inputLevel = $('#input-level');
const inputSubject = $('#input-subject');
const inputChapter = $('#input-chapter');
const inputIgnore = $('#input-ignore');
const inputSystemPrompt = $('#input-system-prompt');

const btnExtract = $('#btn-extract');
const btnGenerate = $('#btn-generate');
const btnDownload = $('#btn-download');
const btnBack1 = $('#btn-back-1');
const btnStartOver = $('#btn-start-over');
const btnAddTopic = $('#btn-add-topic');
const btnSystemPrompt = $('#btn-system-prompt');

const spPanel = $('#sp-panel');
const spBackdrop = $('#sp-backdrop');
const spClose = $('#sp-close');
const spSave = $('#sp-save');
const spCharCount = $('#sp-char-count');

const topicsSummary = $('#topics-summary');
const topicsTbody = $('#topics-tbody');
const flashcardPreview = $('#flashcard-preview');
const resultsStats = $('#results-stats');

const overlay = $('#overlay');
const overlayText = $('#overlay-text');
const overlayHint = $('#overlay-hint');

// ── Step Navigation ──
function goToStep(step) {
    $$('.step-section').forEach(s => s.classList.remove('active'));
    $(`#step-${step}`).classList.add('active');

    // Update step indicator
    for (let i = 1; i <= 3; i++) {
        const dot = $(`#step-dot-${i}`);
        dot.classList.remove('active', 'completed');
        if (i === step) dot.classList.add('active');
        else if (i < step) dot.classList.add('completed');
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ── Overlay ──
function showOverlay(text, hint = 'This may take a minute depending on chapter length.') {
    overlayText.textContent = text;
    overlayHint.textContent = hint;
    overlay.classList.remove('hidden');
}

function hideOverlay() {
    overlay.classList.add('hidden');
}

// ── Toast ──
function showToast(message, type = 'info') {
    const container = $('#toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    // Truncate overly long error messages
    const displayMsg = message.length > 200 ? message.substring(0, 200) + '…' : message;
    toast.textContent = displayMsg;
    container.appendChild(toast);
    // Errors stay longer so users can read them
    const duration = type === 'error' ? 8000 : 5000;
    setTimeout(() => toast.remove(), duration);
}

// ── Validation ──
function validateStep1() {
    const hasFile = state.sessionId !== null;
    const hasLevel = inputLevel.value.trim() !== '';
    const hasSubject = inputSubject.value.trim() !== '';
    const hasChapter = inputChapter.value.trim() !== '';
    btnExtract.disabled = !(hasFile && hasLevel && hasSubject && hasChapter);
}

// ── File Upload ──
function handleFile(file) {
    if (!file || !file.name.toLowerCase().endsWith('.pdf')) {
        showToast('Please upload a valid PDF file.', 'error');
        return;
    }

    showOverlay('Uploading & parsing PDF...', 'Extracting text from your chapter file. Scanned PDFs may take longer (OCR).');

    const formData = new FormData();
    formData.append('file', file);

    fetch('/api/upload', { method: 'POST', body: formData })
        .then(res => {
            if (!res.ok) return res.json().then(d => { throw new Error(d.detail); });
            return res.json();
        })
        .then(data => {
            state.sessionId = data.session_id;
            state.fileName = data.file_name;

            // Show file info
            uploadZone.classList.add('hidden');
            fileInfo.classList.remove('hidden');
            fileName.textContent = data.file_name;
            fileMeta.textContent = `${data.page_count} pages · ${(data.text_length / 1000).toFixed(1)}k characters`;

            validateStep1();
            showToast('PDF uploaded and parsed successfully!', 'success');
        })
        .catch(err => {
            showToast(err.message || 'Upload failed.', 'error');
        })
        .finally(() => hideOverlay());
}

// Upload zone events
uploadZone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) handleFile(e.target.files[0]);
});

uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('dragover');
});
uploadZone.addEventListener('dragleave', () => {
    uploadZone.classList.remove('dragover');
});
uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
});

// File remove
fileRemove.addEventListener('click', () => {
    state.sessionId = null;
    state.fileName = null;
    fileInput.value = '';
    fileInfo.classList.add('hidden');
    uploadZone.classList.remove('hidden');
    validateStep1();
});

// Validate on input change
[inputLevel, inputSubject, inputChapter].forEach(input => {
    input.addEventListener('input', validateStep1);
});

// ── Step 1 → Extract Topics ──
btnExtract.addEventListener('click', () => {
    showOverlay('Analyzing chapter with AI...', 'Gemini is identifying topics and estimating flashcard counts.');

    const formData = new FormData();
    formData.append('session_id', state.sessionId);
    formData.append('topics_to_ignore', inputIgnore.value.trim());
    formData.append('system_prompt', inputSystemPrompt.value.trim());

    fetch('/api/extract-topics', { method: 'POST', body: formData })
        .then(res => {
            if (!res.ok) return res.json().then(d => { throw new Error(d.detail); });
            return res.json();
        })
        .then(data => {
            state.topics = data.topics;
            renderTopics();
            goToStep(2);
            showToast(`Found ${data.topics.length} topics!`, 'success');
        })
        .catch(err => {
            showToast(err.message || 'Topic extraction failed.', 'error');
        })
        .finally(() => hideOverlay());
});

// ── Render Topics Table (with drag-and-drop) ──
let topicDragIndex = null;

function renderTopics() {
    const totalCards = state.topics.reduce((sum, t) => sum + (t.estimated_cards || 0), 0);

    topicsSummary.innerHTML = `
        <div class="stat">
            <div class="stat-value">${state.topics.length}</div>
            <div class="stat-label">Topics Found</div>
        </div>
        <div class="stat">
            <div class="stat-value">${totalCards}</div>
            <div class="stat-label">Estimated Cards</div>
        </div>
    `;

    topicsTbody.innerHTML = '';
    state.topics.forEach((topic, i) => {
        const tr = document.createElement('tr');
        tr.draggable = true;
        tr.dataset.index = i;
        tr.innerHTML = `
            <td class="col-drag"><span class="drag-handle" title="Drag to reorder">⠿</span></td>
            <td class="col-num" style="text-align:center; color: var(--text-muted)">${i + 1}</td>
            <td>
                <input type="text" value="${escapeHtml(topic.topic)}" 
                       data-index="${i}" data-field="topic"
                       class="topic-input">
            </td>
            <td class="col-cards" style="text-align:center">
                <input type="number" value="${topic.estimated_cards}" min="0" max="100"
                       data-index="${i}" data-field="estimated_cards"
                       class="cards-input">
            </td>
            <td class="col-actions" style="text-align:center">
                <button class="btn-delete-row" data-index="${i}" title="Remove topic">🗑</button>
            </td>
        `;

        // Drag events
        tr.addEventListener('dragstart', (e) => {
            topicDragIndex = i;
            tr.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
        });
        tr.addEventListener('dragend', () => {
            tr.classList.remove('dragging');
            topicDragIndex = null;
            topicsTbody.querySelectorAll('tr').forEach(r => r.classList.remove('drag-over-top', 'drag-over-bottom'));
        });
        tr.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const rect = tr.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;
            tr.classList.remove('drag-over-top', 'drag-over-bottom');
            if (e.clientY < midY) {
                tr.classList.add('drag-over-top');
            } else {
                tr.classList.add('drag-over-bottom');
            }
        });
        tr.addEventListener('dragleave', () => {
            tr.classList.remove('drag-over-top', 'drag-over-bottom');
        });
        tr.addEventListener('drop', (e) => {
            e.preventDefault();
            if (topicDragIndex === null || topicDragIndex === i) return;
            const rect = tr.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;
            const insertBefore = e.clientY < midY;

            const [moved] = state.topics.splice(topicDragIndex, 1);
            let targetIdx = i;
            if (topicDragIndex < i) targetIdx--;
            if (!insertBefore) targetIdx++;
            state.topics.splice(targetIdx, 0, moved);
            renderTopics();
        });

        topicsTbody.appendChild(tr);
    });

    // Bind edit events
    topicsTbody.querySelectorAll('.topic-input, .cards-input').forEach(input => {
        input.addEventListener('change', (e) => {
            const idx = parseInt(e.target.dataset.index);
            const field = e.target.dataset.field;
            const value = field === 'estimated_cards' ? parseInt(e.target.value) || 0 : e.target.value;
            state.topics[idx][field] = value;
            renderTopics();
        });
    });

    // Bind delete events
    topicsTbody.querySelectorAll('.btn-delete-row').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const idx = parseInt(e.target.dataset.index);
            state.topics.splice(idx, 1);
            renderTopics();
        });
    });
}

// Add new topic
btnAddTopic.addEventListener('click', () => {
    state.topics.push({ topic: 'New Topic', estimated_cards: 5 });
    renderTopics();
    // Focus on the last topic input
    const inputs = topicsTbody.querySelectorAll('.topic-input');
    if (inputs.length) {
        const lastInput = inputs[inputs.length - 1];
        lastInput.focus();
        lastInput.select();
    }
});

// ── Step 2 → Generate Flashcards ──
btnGenerate.addEventListener('click', () => {
    const validTopics = state.topics.filter(t => t.estimated_cards > 0 && t.topic.trim());
    if (!validTopics.length) {
        showToast('No valid topics to generate cards for.', 'error');
        return;
    }

    showOverlay('Generating flashcards with AI...', 'Gemini is creating simplified, retention-optimized cards.');

    const formData = new FormData();
    formData.append('session_id', state.sessionId);
    formData.append('topics', JSON.stringify(validTopics));
    formData.append('level', inputLevel.value.trim());
    formData.append('subject', inputSubject.value.trim());
    formData.append('chapter', inputChapter.value.trim());
    formData.append('system_prompt', inputSystemPrompt.value.trim());

    fetch('/api/generate-cards', { method: 'POST', body: formData })
        .then(res => {
            if (!res.ok) return res.json().then(d => { throw new Error(d.detail); });
            return res.json();
        })
        .then(data => {
            state.flashcards = data.flashcards;
            state.downloadFile = data.download_file;
            renderFlashcards();
            goToStep(3);

            const totalCards = data.flashcards.reduce((sum, t) => sum + (t.flashcards?.length || 0), 0);
            showToast(`Generated ${totalCards} flashcards!`, 'success');

            // Auto-save to Supabase so no API call goes to waste
            saveChapterToDb(true);
        })
        .catch(err => {
            showToast(err.message || 'Card generation failed.', 'error');
        })
        .finally(() => hideOverlay());
});

// ── Render Flashcards (editable + drag-and-drop) ──
function renderFlashcards() {
    const totalCards = state.flashcards.reduce((sum, t) => sum + (t.flashcards?.length || 0), 0);
    const totalTopics = state.flashcards.length;

    resultsStats.innerHTML = `
        <div class="stat">
            <div class="stat-value">${totalTopics}</div>
            <div class="stat-label">Topics</div>
        </div>
        <div class="stat">
            <div class="stat-value">${totalCards}</div>
            <div class="stat-label">Total Cards</div>
        </div>
    `;

    flashcardPreview.innerHTML = '';
    state.flashcards.forEach((topicGroup, tIdx) => {
        const group = document.createElement('div');
        group.className = 'topic-group';

        const cards = topicGroup.flashcards || [];

        // Header
        const header = document.createElement('div');
        header.className = 'topic-group-header';
        header.innerHTML = `
            <span class="topic-group-title">${escapeHtml(topicGroup.topic)}</span>
            <span class="topic-group-count">${cards.length} cards</span>
        `;
        header.addEventListener('click', () => {
            cardsContainer.classList.toggle('hidden');
        });
        group.appendChild(header);

        // Cards container
        const cardsContainer = document.createElement('div');
        cardsContainer.className = 'topic-group-cards';
        cardsContainer.dataset.topicIndex = tIdx;

        let cardDragIndex = null;

        cards.forEach((card, cIdx) => {
            const row = document.createElement('div');
            row.className = 'flashcard-row';
            row.draggable = true;
            row.dataset.cardIndex = cIdx;

            row.innerHTML = `
                <div class="flashcard-drag"><span class="drag-handle" title="Drag to reorder">⠿</span></div>
                <div class="flashcard-term" contenteditable="true">${escapeHtml(card.term)}</div>
                <div class="flashcard-def" contenteditable="true">${escapeHtml(card.definition)}</div>
                <div class="flashcard-actions">
                    <button class="btn-delete-card" title="Delete card">🗑</button>
                </div>
            `;

            // Inline edit events
            const termEl = row.querySelector('.flashcard-term');
            const defEl = row.querySelector('.flashcard-def');
            termEl.addEventListener('blur', () => {
                state.flashcards[tIdx].flashcards[cIdx].term = termEl.textContent.trim();
            });
            defEl.addEventListener('blur', () => {
                state.flashcards[tIdx].flashcards[cIdx].definition = defEl.textContent.trim();
            });
            // Prevent Enter from creating new lines in term field
            termEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); termEl.blur(); }
            });

            // Delete card
            row.querySelector('.btn-delete-card').addEventListener('click', () => {
                state.flashcards[tIdx].flashcards.splice(cIdx, 1);
                renderFlashcards();
            });

            // Drag events (within same topic group)
            row.addEventListener('dragstart', (e) => {
                cardDragIndex = cIdx;
                row.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', `card-${tIdx}-${cIdx}`);
            });
            row.addEventListener('dragend', () => {
                row.classList.remove('dragging');
                cardDragIndex = null;
                cardsContainer.querySelectorAll('.flashcard-row').forEach(r => r.classList.remove('drag-over-top', 'drag-over-bottom'));
            });
            row.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = row.getBoundingClientRect();
                const midY = rect.top + rect.height / 2;
                row.classList.remove('drag-over-top', 'drag-over-bottom');
                if (e.clientY < midY) {
                    row.classList.add('drag-over-top');
                } else {
                    row.classList.add('drag-over-bottom');
                }
            });
            row.addEventListener('dragleave', () => {
                row.classList.remove('drag-over-top', 'drag-over-bottom');
            });
            row.addEventListener('drop', (e) => {
                e.preventDefault();
                if (cardDragIndex === null || cardDragIndex === cIdx) return;
                const rect = row.getBoundingClientRect();
                const midY = rect.top + rect.height / 2;
                const insertBefore = e.clientY < midY;

                const arr = state.flashcards[tIdx].flashcards;
                const [moved] = arr.splice(cardDragIndex, 1);
                let targetIdx = cIdx;
                if (cardDragIndex < cIdx) targetIdx--;
                if (!insertBefore) targetIdx++;
                arr.splice(targetIdx, 0, moved);
                renderFlashcards();
            });

            cardsContainer.appendChild(row);
        });

        group.appendChild(cardsContainer);

        // Add Card button
        const addBtn = document.createElement('button');
        addBtn.className = 'btn btn-outline btn-add-card';
        addBtn.textContent = '+ Add Card';
        addBtn.addEventListener('click', () => {
            if (!state.flashcards[tIdx].flashcards) state.flashcards[tIdx].flashcards = [];
            state.flashcards[tIdx].flashcards.push({ term: '', definition: '' });
            renderFlashcards();
            // Focus on the new card's term field
            const lastGroup = flashcardPreview.querySelectorAll('.topic-group')[tIdx];
            if (lastGroup) {
                const newTerms = lastGroup.querySelectorAll('.flashcard-term[contenteditable]');
                if (newTerms.length) newTerms[newTerms.length - 1].focus();
            }
        });
        group.appendChild(addBtn);

        flashcardPreview.appendChild(group);
    });
}

// ── Download (client-side from edited state) ──
btnDownload.addEventListener('click', () => {
    const json = JSON.stringify(state.flashcards, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = state.downloadFile || 'flashcards.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
});

// ── Navigation ──
btnBack1.addEventListener('click', () => goToStep(1));

btnStartOver.addEventListener('click', () => {
    // Reset state
    state.sessionId = null;
    state.fileName = null;
    state.topics = [];
    state.flashcards = [];
    state.downloadFile = null;

    // Reset UI
    fileInput.value = '';
    fileInfo.classList.add('hidden');
    uploadZone.classList.remove('hidden');
    inputLevel.value = '';
    inputSubject.value = '';
    inputChapter.value = '';
    inputIgnore.value = '';
    inputSystemPrompt.value = '';
    btnExtract.disabled = true;

    goToStep(1);
});

// ── Helpers ──
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
}

// ── System Prompt Side Panel ──
function openSystemPromptPanel() {
    spPanel.classList.remove('hidden');
    spBackdrop.classList.remove('hidden');
    updateCharCount();
    inputSystemPrompt.focus();
}

function closeSystemPromptPanel() {
    spPanel.classList.add('hidden');
    spBackdrop.classList.add('hidden');
    updateSystemPromptButton();
}

function updateCharCount() {
    const len = inputSystemPrompt.value.length;
    spCharCount.textContent = `${len.toLocaleString()} chars`;
}

function updateSystemPromptButton() {
    const hasPrompt = inputSystemPrompt.value.trim().length > 0;
    btnSystemPrompt.textContent = hasPrompt ? '⚙ System Prompt ✓' : '⚙ System Prompt';
    btnSystemPrompt.style.color = hasPrompt ? 'var(--success)' : '';
    btnSystemPrompt.style.borderColor = hasPrompt ? 'rgba(52, 211, 153, 0.3)' : '';
}

btnSystemPrompt.addEventListener('click', openSystemPromptPanel);
spClose.addEventListener('click', closeSystemPromptPanel);
spSave.addEventListener('click', closeSystemPromptPanel);
spBackdrop.addEventListener('click', closeSystemPromptPanel);
inputSystemPrompt.addEventListener('input', updateCharCount);

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !spPanel.classList.contains('hidden')) {
        closeSystemPromptPanel();
    }
    if (e.key === 'Escape' && !scPanel.classList.contains('hidden')) {
        closeSavedPanel();
    }
});

// Init button state
updateSystemPromptButton();

// ── Saved Chapters Side Panel ──
const btnSaved = $('#btn-saved');
const savedBadge = $('#saved-badge');
const scPanel = $('#sc-panel');
const scBackdrop = $('#sc-backdrop');
const scClose = $('#sc-close');
const scList = $('#sc-list');
const scEmpty = $('#sc-empty');
const btnSaveToDb = $('#btn-save-to-db');

// Track the currently loaded chapter (when viewing a saved one)
let loadedChapterId = null;

function openSavedPanel() {
    scPanel.classList.remove('hidden');
    scBackdrop.classList.remove('hidden');
    fetchSavedChapters();
}

function closeSavedPanel() {
    scPanel.classList.add('hidden');
    scBackdrop.classList.add('hidden');
}

btnSaved.addEventListener('click', openSavedPanel);
scClose.addEventListener('click', closeSavedPanel);
scBackdrop.addEventListener('click', closeSavedPanel);

// ── Fetch & Render Saved Chapters ──
async function fetchSavedChapters() {
    scList.innerHTML = '<div class="sc-loading"><div class="spinner"></div>Loading...</div>';
    scEmpty.classList.add('hidden');

    try {
        const res = await fetch('/api/chapters');
        if (!res.ok) throw new Error('Failed to load');
        const data = await res.json();
        const chapters = data.chapters || [];

        // Update badge
        if (chapters.length > 0) {
            savedBadge.textContent = chapters.length;
            savedBadge.classList.remove('hidden');
        } else {
            savedBadge.classList.add('hidden');
        }

        if (chapters.length === 0) {
            scList.innerHTML = '';
            scEmpty.classList.remove('hidden');
            return;
        }

        scEmpty.classList.add('hidden');
        scList.innerHTML = '';
        chapters.forEach(ch => {
            const item = document.createElement('div');
            item.className = 'sc-item';
            item.innerHTML = `
                <div class="sc-item-info">
                    <div class="sc-item-name">${escapeHtml(ch.chapter_name)}</div>
                    <div class="sc-item-meta">
                        <span>${escapeHtml(ch.subject || '')}${ch.level ? ' · ' + escapeHtml(ch.level) : ''}</span>
                        <span>📇 ${ch.card_count} cards</span>
                        <span>${timeAgo(ch.updated_at)}</span>
                    </div>
                </div>
                <div class="sc-item-actions">
                    <button class="sc-btn-rename" title="Rename">✏️</button>
                    <button class="sc-btn-download" title="Download JSON">⬇</button>
                    <button class="sc-btn-delete" title="Delete">🗑</button>
                </div>
            `;

            // Click on the item body to load it
            item.querySelector('.sc-item-info').addEventListener('click', () => {
                loadSavedChapter(ch.id, ch.chapter_name, ch.level, ch.subject);
            });

            // Rename button
            item.querySelector('.sc-btn-rename').addEventListener('click', (e) => {
                e.stopPropagation();
                startRenameChapter(ch, item);
            });

            // Download button
            item.querySelector('.sc-btn-download').addEventListener('click', (e) => {
                e.stopPropagation();
                downloadSavedChapter(ch.id, ch.chapter_name);
            });

            // Delete button
            item.querySelector('.sc-btn-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                deleteSavedChapter(ch.id, ch.chapter_name, item);
            });

            scList.appendChild(item);
        });
    } catch (err) {
        scList.innerHTML = '<div class="sc-loading" style="color:var(--danger)">Failed to load chapters</div>';
        console.error(err);
    }
}

// ── Rename a saved chapter inline ──
function startRenameChapter(ch, itemEl) {
    const nameEl = itemEl.querySelector('.sc-item-name');
    const actionsEl = itemEl.querySelector('.sc-item-actions');
    const originalName = ch.chapter_name;

    // Replace name with input
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'sc-rename-input';
    input.value = originalName;
    nameEl.replaceWith(input);
    input.focus();
    input.select();

    // Replace action buttons with confirm/cancel
    const origActionsHTML = actionsEl.innerHTML;
    actionsEl.innerHTML = `
        <button class="sc-btn-confirm" title="Confirm">✓</button>
        <button class="sc-btn-cancel" title="Cancel">✕</button>
    `;

    function revert() {
        const newNameEl = document.createElement('div');
        newNameEl.className = 'sc-item-name';
        newNameEl.textContent = ch.chapter_name;
        input.replaceWith(newNameEl);
        actionsEl.innerHTML = origActionsHTML;
        // Re-bind the action buttons
        rebindItemActions(itemEl, ch);
    }

    async function confirmRename() {
        const newName = input.value.trim();
        if (!newName || newName === originalName) {
            revert();
            return;
        }
        try {
            const res = await fetch(`/api/chapters/${ch.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chapter_name: newName }),
            });
            if (!res.ok) throw new Error('Rename failed');
            ch.chapter_name = newName;
            showToast(`Renamed to "${newName}"`, 'success');
        } catch (err) {
            showToast(err.message || 'Failed to rename chapter.', 'error');
        }
        revert();
    }

    actionsEl.querySelector('.sc-btn-confirm').addEventListener('click', (e) => {
        e.stopPropagation();
        confirmRename();
    });
    actionsEl.querySelector('.sc-btn-cancel').addEventListener('click', (e) => {
        e.stopPropagation();
        revert();
    });
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); confirmRename(); }
        if (e.key === 'Escape') { e.preventDefault(); revert(); }
    });
    // Prevent click on input from loading the chapter
    input.addEventListener('click', (e) => e.stopPropagation());
}

// ── Re-bind action buttons after rename revert ──
function rebindItemActions(itemEl, ch) {
    const renameBtn = itemEl.querySelector('.sc-btn-rename');
    const downloadBtn = itemEl.querySelector('.sc-btn-download');
    const deleteBtn = itemEl.querySelector('.sc-btn-delete');

    if (renameBtn) {
        renameBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            startRenameChapter(ch, itemEl);
        });
    }
    if (downloadBtn) {
        downloadBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            downloadSavedChapter(ch.id, ch.chapter_name);
        });
    }
    if (deleteBtn) {
        deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            deleteSavedChapter(ch.id, ch.chapter_name, itemEl);
        });
    }

    // Re-bind click on item info to load chapter
    const infoEl = itemEl.querySelector('.sc-item-info');
    if (infoEl) {
        infoEl.addEventListener('click', () => {
            loadSavedChapter(ch.id, ch.chapter_name, ch.level, ch.subject);
        });
    }
}

// ── Load a saved chapter into the cards view ──
async function loadSavedChapter(id, chapterName, level, subject) {
    closeSavedPanel();
    showOverlay('Loading saved chapter...', 'Fetching flashcards from the database.');

    try {
        const res = await fetch(`/api/chapters/${id}`);
        if (!res.ok) throw new Error('Failed to load chapter');
        const data = await res.json();

        state.flashcards = data.flashcards_json || [];
        state.downloadFile = `${chapterName.replace(/[^a-zA-Z0-9]/g, '_')}_flashcards.json`;
        loadedChapterId = id;

        // Update metadata fields
        inputChapter.value = chapterName;
        if (level) inputLevel.value = level;
        if (subject) inputSubject.value = subject;

        // Update save button text
        btnSaveToDb.innerHTML = '💾 Update in Library';

        renderFlashcards();
        goToStep(3);
        showToast(`Loaded "${chapterName}"`, 'success');
    } catch (err) {
        showToast(err.message || 'Failed to load chapter.', 'error');
    } finally {
        hideOverlay();
    }
}

// ── Save / Auto-save to DB ──
async function saveChapterToDb(silent = false) {
    const chapterName = inputChapter.value.trim();
    if (!chapterName) {
        showToast('Chapter name is required to save.', 'error');
        return;
    }
    if (!state.flashcards.length) {
        showToast('No flashcards to save.', 'error');
        return;
    }

    try {
        if (loadedChapterId) {
            // UPDATE existing
            const res = await fetch(`/api/chapters/${loadedChapterId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chapter_name: chapterName,
                    level: inputLevel.value.trim(),
                    subject: inputSubject.value.trim(),
                    flashcards_json: state.flashcards,
                }),
            });
            if (!res.ok) throw new Error('Update failed');
            if (!silent) showToast('Chapter updated in library!', 'success');
        } else {
            // INSERT new
            const res = await fetch('/api/chapters', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chapter_name: chapterName,
                    level: inputLevel.value.trim(),
                    subject: inputSubject.value.trim(),
                    flashcards_json: state.flashcards,
                }),
            });
            if (!res.ok) throw new Error('Save failed');
            const saved = await res.json();
            loadedChapterId = saved.id;
            btnSaveToDb.innerHTML = '💾 Update in Library';
            if (!silent) showToast('Chapter saved to library!', 'success');
        }

        // Refresh badge count
        fetchBadgeCount();
    } catch (err) {
        showToast(err.message || 'Failed to save chapter.', 'error');
    }
}

// Wire up the Save to Library button
btnSaveToDb.addEventListener('click', () => saveChapterToDb(false));

// ── Download a saved chapter ──
async function downloadSavedChapter(id, chapterName) {
    try {
        const res = await fetch(`/api/chapters/${id}`);
        if (!res.ok) throw new Error('Failed to fetch');
        const data = await res.json();

        const json = JSON.stringify(data.flashcards_json, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${chapterName.replace(/[^a-zA-Z0-9]/g, '_')}_flashcards.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('Download started!', 'success');
    } catch (err) {
        showToast('Download failed.', 'error');
    }
}

// ── Delete a saved chapter ──
async function deleteSavedChapter(id, name, itemEl) {
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;

    try {
        const res = await fetch(`/api/chapters/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Delete failed');
        itemEl.remove();
        showToast(`"${name}" deleted.`, 'success');

        // If we're currently viewing this chapter, clear state
        if (loadedChapterId === id) {
            loadedChapterId = null;
            btnSaveToDb.innerHTML = '💾 Save to Library';
        }

        // Check if list is now empty
        if (!scList.children.length) {
            scEmpty.classList.remove('hidden');
        }

        fetchBadgeCount();
    } catch (err) {
        showToast('Failed to delete chapter.', 'error');
    }
}

// ── Badge count helper ──
async function fetchBadgeCount() {
    try {
        const res = await fetch('/api/chapters');
        if (!res.ok) return;
        const data = await res.json();
        const count = (data.chapters || []).length;
        if (count > 0) {
            savedBadge.textContent = count;
            savedBadge.classList.remove('hidden');
        } else {
            savedBadge.classList.add('hidden');
        }
    } catch {
        // silently fail
    }
}

// ── Time ago helper ──
function timeAgo(dateStr) {
    const now = new Date();
    const then = new Date(dateStr);
    const diffMs = now - then;
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay}d ago`;
    return then.toLocaleDateString();
}

// ── Reset loadedChapterId on Start Over ──
const _originalStartOver = btnStartOver.onclick;
btnStartOver.addEventListener('click', () => {
    loadedChapterId = null;
    btnSaveToDb.innerHTML = '💾 Save to Library';
});

// ── Load badge count on page init ──
fetchBadgeCount();
