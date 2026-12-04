// ==========================================
// Caesarstone Israel Countertop Picker Modal
// Categorized popup (just like Tambour / Bluran / Formex)
// ==========================================
(function () {
    'use strict';

    var _activeCat = 'all';
    var _searchQuery = '';

    function _injectStyles() {
        if (document.getElementById('cs-picker-styles')) return;
        var st = document.createElement('style');
        st.id = 'cs-picker-styles';
        st.textContent =
            '.cs-modal-overlay{position:fixed;inset:0;z-index:9600;background:rgba(15,23,42,.55);' +
            'backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);display:flex;align-items:center;' +
            'justify-content:center;padding:16px;box-sizing:border-box;direction:rtl}' +
            '.cs-modal{background:#fff;border-radius:20px;width:100%;max-width:860px;height:min(86vh,760px);' +
            'display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 64px rgba(15,23,42,.32);' +
            'border:1px solid #e2e8f0;font-family:inherit}' +
            '.cs-modal-header{display:flex;align-items:center;justify-content:space-between;padding:14px 20px;' +
            'background:#f8fafc;border-bottom:1px solid #e2e8f0;gap:12px}' +
            '.cs-modal-title{display:flex;align-items:center;gap:10px;font-size:1.05rem;font-weight:800;color:#0f172a}' +
            '.cs-modal-title-sub{font-size:.76rem;font-weight:600;color:#64748b}' +
            '.cs-modal-close{width:34px;height:34px;border-radius:10px;border:1px solid #e2e8f0;background:#fff;' +
            'color:#475569;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:1rem}' +
            '.cs-modal-close:hover{background:#fee2e2;color:#dc2626;border-color:#fecaca}' +
            '.cs-modal-toolbar{padding:12px 18px 10px;border-bottom:1px solid #e2e8f0;display:flex;flex-direction:column;gap:10px;background:#fff}' +
            '.cs-search-wrap{position:relative;display:flex;align-items:center}' +
            '.cs-search-wrap i{position:absolute;right:12px;color:#94a3b8;font-size:.88rem;pointer-events:none}' +
            '.cs-search-input{width:100%;padding:9px 36px 9px 12px;border:1.5px solid #cbd5e1;border-radius:10px;' +
            'font-family:inherit;font-size:.86rem;outline:none;background:#f8fafc;color:#0f172a;box-sizing:border-box}' +
            '.cs-search-input:focus{border-color:#2563eb;background:#fff}' +
            '.cs-cats-row{display:flex;flex-wrap:wrap;gap:6px}' +
            '.cs-cat-btn{padding:5px 11px;border-radius:999px;border:1px solid #cbd5e1;background:#f8fafc;' +
            'color:#334155;font-family:inherit;font-size:.74rem;font-weight:700;cursor:pointer;transition:all .15s}' +
            '.cs-cat-btn:hover{border-color:#2563eb;color:#1d4ed8}' +
            '.cs-cat-btn.active{background:#1e3a5f;border-color:#1e3a5f;color:#fff}' +
            '.cs-cat-sep{width:1px;background:#e2e8f0;margin:2px 2px}' +
            '.cs-modal-grid{flex:1 1 auto;min-height:0;overflow-y:auto;padding:14px 18px 18px;display:grid;' +
            'grid-template-columns:repeat(auto-fill,minmax(148px,1fr));grid-auto-rows:max-content;gap:12px;align-content:start;background:#f8fafc}' +
            '.cs-card{position:relative;display:flex;flex-direction:column;align-self:start;border-radius:12px;overflow:hidden;' +
            'border:2px solid #e2e8f0;background:#fff;cursor:pointer;padding:0;text-align:right;font-family:inherit;' +
            'transition:transform .12s,border-color .15s,box-shadow .15s}' +
            '.cs-card:hover{transform:translateY(-2px);border-color:#2563eb;box-shadow:0 8px 20px rgba(37,99,235,.14)}' +
            '.cs-card.active{border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.22)}' +
            '.cs-card-thumb{width:100%;height:84px;flex:0 0 84px;background:#e2e8f0;overflow:hidden;position:relative}' +
            '.cs-card-thumb img{width:100%;height:100%;object-fit:cover;display:block}' +
            '.cs-card-check{position:absolute;top:6px;left:6px;width:22px;height:22px;border-radius:50%;' +
            'background:#2563eb;color:#fff;display:none;align-items:center;justify-content:center;font-size:.7rem;' +
            'box-shadow:0 2px 6px rgba(0,0,0,.25)}' +
            '.cs-card.active .cs-card-check{display:flex}' +
            '.cs-card-body{padding:8px 9px 9px;display:flex;flex-direction:column;gap:2px}' +
            '.cs-card-code{font-size:.84rem;font-weight:800;color:#0f172a;line-height:1.15}' +
            '.cs-card-name{font-size:.74rem;font-weight:600;color:#475569;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.cs-card-meta{display:flex;align-items:center;gap:4px;margin-top:3px;flex-wrap:wrap}' +
            '.cs-card-tag{font-size:.63rem;font-weight:700;padding:1px 6px;border-radius:999px;background:#eff6ff;color:#1d4ed8}' +
            '.cs-card-tag.matte{background:#f1f5f9;color:#475569}' +
            '.cs-empty{grid-column:1/-1;text-align:center;padding:48px 16px;color:#64748b;font-size:.9rem;font-weight:600}';
        document.head.appendChild(st);
    }

    function _currentSelectedId() {
        if (typeof window._kitchenCountertopBrand === 'function') {
            var b = window._kitchenCountertopBrand();
            return b ? b.id : '';
        }
        return (typeof state !== 'undefined' && state && state.countertopBrand) || '';
    }

    function _renderGrid(overlay) {
        var grid = overlay.querySelector('.cs-modal-grid');
        var countEl = overlay.querySelector('.cs-modal-title-sub');
        var list = window.CAESARSTONE_CATALOG || [];
        var q = (_searchQuery || '').trim().toLowerCase();
        var filtered = list.filter(function (item) {
            if (_activeCat !== 'all') {
                if (_activeCat.indexOf('mat:') === 0) {
                    if (item.material !== _activeCat.slice(4)) return false;
                } else if (_activeCat.indexOf('col:') === 0) {
                    if (item.color !== _activeCat.slice(4)) return false;
                }
            }
            if (q) {
                var hay = (item.code + ' ' + item.name + ' ' + item.material + ' ' + item.color + ' ' + item.finishLabel).toLowerCase();
                if (hay.indexOf(q) === -1) return false;
            }
            return true;
        });

        if (countEl) countEl.textContent = filtered.length + ' מתוך ' + list.length + ' דגמים';

        if (!filtered.length) {
            grid.innerHTML = '<div class="cs-empty">לא נמצאו דגמים תואמים לחיפוש</div>';
            return;
        }

        var activeId = _currentSelectedId();
        grid.innerHTML = filtered.map(function (item) {
            var isAct = item.id === activeId;
            return '<button type="button" class="cs-card' + (isAct ? ' active' : '') + '" data-id="' + item.id + '">' +
                '<div class="cs-card-thumb">' +
                    '<img src="' + item.thumb + '" alt="' + item.code + ' ' + item.name + '" loading="lazy">' +
                    '<span class="cs-card-check"><i class="fa-solid fa-check"></i></span>' +
                '</div>' +
                '<div class="cs-card-body">' +
                    '<div class="cs-card-code">' + item.code + '</div>' +
                    '<div class="cs-card-name" title="' + item.name + '">' + item.name + '</div>' +
                    '<div class="cs-card-meta">' +
                        '<span class="cs-card-tag">' + item.material + '</span>' +
                        '<span class="cs-card-tag matte">' + item.finishLabel + '</span>' +
                    '</div>' +
                '</div>' +
            '</button>';
        }).join('');

        grid.querySelectorAll('.cs-card').forEach(function (card) {
            card.addEventListener('click', function () {
                var id = card.getAttribute('data-id');
                if (typeof window._setKitchenCountertopBrand === 'function') {
                    window._setKitchenCountertopBrand(id);
                }
                window.closeCaesarstonePicker();
            });
        });
    }

    window.closeCaesarstonePicker = function () {
        var el = document.getElementById('cs-picker-overlay');
        if (el) el.remove();
        if (window._csPickerKeyHandler) {
            document.removeEventListener('keydown', window._csPickerKeyHandler);
            window._csPickerKeyHandler = null;
        }
    };

    window.openCaesarstonePicker = function () {
        _injectStyles();
        window.closeCaesarstonePicker();

        var list = window.CAESARSTONE_CATALOG || [];
        var countBy = function (key, val) {
            return list.filter(function (x) { return x[key] === val; }).length;
        };

        var matCats = ['קוורץ', 'פורצלן', 'ICON'].filter(function (m) { return countBy('material', m) > 0; });
        var colCats = ['לבן', 'אפור', 'בז\'', 'חום', 'שחור'].filter(function (c) { return countBy('color', c) > 0; });

        var catsHtml = '<button type="button" class="cs-cat-btn' + (_activeCat === 'all' ? ' active' : '') + '" data-cat="all">הכל (' + list.length + ')</button>';
        matCats.forEach(function (m) {
            var k = 'mat:' + m;
            catsHtml += '<button type="button" class="cs-cat-btn' + (_activeCat === k ? ' active' : '') + '" data-cat="' + k + '">' + m + ' (' + countBy('material', m) + ')</button>';
        });
        catsHtml += '<span class="cs-cat-sep"></span>';
        colCats.forEach(function (c) {
            var k = 'col:' + c;
            catsHtml += '<button type="button" class="cs-cat-btn' + (_activeCat === k ? ' active' : '') + '" data-cat="' + k + '">' + c + ' (' + countBy('color', c) + ')</button>';
        });

        var overlay = document.createElement('div');
        overlay.id = 'cs-picker-overlay';
        overlay.className = 'cs-modal-overlay';
        overlay.innerHTML =
            '<div class="cs-modal" role="dialog" aria-modal="true" aria-label="מניפת אבן קיסר">' +
                '<div class="cs-modal-header">' +
                    '<div class="cs-modal-title">' +
                        '<i class="fa-solid fa-gem" style="color:#2563eb;"></i>' +
                        '<span>מניפת אבן קיסר</span>' +
                        '<span class="cs-modal-title-sub"></span>' +
                    '</div>' +
                    '<button type="button" class="cs-modal-close" aria-label="סגור"><i class="fa-solid fa-xmark"></i></button>' +
                '</div>' +
                '<div class="cs-modal-toolbar">' +
                    '<div class="cs-search-wrap">' +
                        '<i class="fa-solid fa-magnifying-glass"></i>' +
                        '<input type="text" class="cs-search-input" placeholder="חפש לפי מספר דגם או שם (למשל: 5144, Rossa, Calacatta)..." value="' + (_searchQuery || '').replace(/"/g, '&quot;') + '">' +
                    '</div>' +
                    '<div class="cs-cats-row">' + catsHtml + '</div>' +
                '</div>' +
                '<div class="cs-modal-grid"></div>' +
            '</div>';

        document.body.appendChild(overlay);

        overlay.addEventListener('click', function (e) {
            if (e.target === overlay) window.closeCaesarstonePicker();
        });
        overlay.querySelector('.cs-modal-close').addEventListener('click', window.closeCaesarstonePicker);

        var searchInput = overlay.querySelector('.cs-search-input');
        searchInput.addEventListener('input', function () {
            _searchQuery = searchInput.value;
            _renderGrid(overlay);
        });
        searchInput.addEventListener('keydown', function (e) { e.stopPropagation(); });

        overlay.querySelectorAll('.cs-cat-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                _activeCat = btn.getAttribute('data-cat');
                overlay.querySelectorAll('.cs-cat-btn').forEach(function (b) {
                    b.classList.toggle('active', b === btn);
                });
                _renderGrid(overlay);
            });
        });

        window._csPickerKeyHandler = function (e) {
            if (e.key === 'Escape') window.closeCaesarstonePicker();
        };
        document.addEventListener('keydown', window._csPickerKeyHandler);

        _renderGrid(overlay);
        setTimeout(function () { searchInput.focus(); }, 30);
    };
})();
