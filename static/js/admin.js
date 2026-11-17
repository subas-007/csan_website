'use strict';
// Admin UI behaviour. Loaded as an external file; the CSP forbids inline scripts.
document.addEventListener('DOMContentLoaded', function () {
  // Sidebar toggle (mobile)
  var toggle = document.querySelector('.sb-toggle');
  var sidebar = document.getElementById('sidebar');
  if (toggle && sidebar) {
    toggle.addEventListener('click', function () {
      var open = sidebar.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  // Confirmation for destructive forms: <form data-confirm="...">
  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (!window.confirm(form.getAttribute('data-confirm'))) e.preventDefault();
    });
  });

  // Prevent double submission
  document.querySelectorAll('form').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (e.defaultPrevented) return;
      var btn = form.querySelector('button[type=submit]');
      if (btn) setTimeout(function () { btn.disabled = true; }, 0);
    });
  });

  // Local image preview for file inputs (object URLs only; nothing leaves the browser)
  document.querySelectorAll('input[type=file][data-preview]').forEach(function (input) {
    input.addEventListener('change', function () {
      var old = input.parentNode.querySelector('.preview-img');
      if (old) { URL.revokeObjectURL(old.src); old.remove(); }
      var file = input.files && input.files[0];
      if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return;
      var img = document.createElement('img');
      img.className = 'preview-img';
      img.alt = 'Selected image preview';
      img.src = URL.createObjectURL(file);
      input.after(img);
    });
  });

  // Minimal markdown toolbar
  document.querySelectorAll('.md-toolbar').forEach(function (bar) {
    var ta = document.getElementById(bar.getAttribute('data-for'));
    if (!ta) return;
    bar.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-md]');
      if (!btn) return;
      var s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en) || 'text';
      var map = {
        h2: function () { return '\n## ' + sel + '\n'; },
        bold: function () { return '**' + sel + '**'; },
        italic: function () { return '*' + sel + '*'; },
        link: function () { return '[' + sel + '](https://)'; },
        ul: function () { return sel.split('\n').map(function (l) { return '- ' + l; }).join('\n'); },
        quote: function () { return sel.split('\n').map(function (l) { return '> ' + l; }).join('\n'); },
      };
      var out = map[btn.getAttribute('data-md')]();
      ta.setRangeText(out, s, en, 'end');
      ta.focus();
    });
  });
});
