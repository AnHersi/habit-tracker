// Loaded before the first paint. Inside a frame (the Notion embed) the page uses the compact layout in style.css.
document.documentElement.classList.toggle('embedded', window.self !== window.top);
