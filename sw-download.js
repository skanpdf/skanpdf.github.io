/*
 * SkanPDF: выдача готового PDF из кэша браузера по адресу <scope>download/skanpdf-….pdf.
 *
 * Подключается в сгенерированный Workbox service worker через importScripts (vite.config.ts).
 * Страница кладёт PDF в Cache API (src/lib/pdf-download-cache.ts), а здесь он отдаётся как
 * обычный файл: Content-Type: application/pdf, имя и .pdf берутся из конца адреса.
 *
 * Нарочно НЕТ Content-Disposition: attachment (Safari тогда обходит service worker) и
 * НЕТ application/octet-stream. Ничего не уходит в сеть: нет записи в кэше — отвечаем 404
 * текстом, а не страницей сайта.
 *
 * Имена кэша и заголовков совпадают с src/lib/pdf-download-cache.ts (это проверяет тест).
 */
(function () {
  var CACHE_NAME = "skanpdf-downloads";
  var DOWNLOAD_DIR = "download/";
  var SW_HEADER = "x-skanpdf-sw";

  function baseHeaders(type) {
    var headers = new Headers();
    headers.set("Content-Type", type);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set(SW_HEADER, "1");
    return headers;
  }

  function notFound() {
    var headers = baseHeaders("text/plain; charset=utf-8");
    return new Response("Файл не найден. Вернитесь в SkanPDF и нажмите «Скачать» ещё раз.", {
      status: 404,
      headers: headers,
    });
  }

  function respond(request, blob) {
    var size = blob.size;
    var headers = baseHeaders("application/pdf");
    headers.set("Accept-Ranges", "bytes");
    var range = request.headers.get("range");
    if (range) {
      var m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      var start;
      var end;
      if (m && (m[1] !== "" || m[2] !== "")) {
        if (m[1] === "") {
          start = Math.max(0, size - Number(m[2]));
          end = size - 1;
        } else {
          start = Number(m[1]);
          end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
        }
      }
      if (start === undefined || start > end || start >= size) {
        headers.set("Content-Range", "bytes */" + size);
        return new Response(null, { status: 416, headers: headers });
      }
      headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
      headers.set("Content-Length", String(end - start + 1));
      return new Response(request.method === "HEAD" ? null : blob.slice(start, end + 1), {
        status: 206,
        headers: headers,
      });
    }
    headers.set("Content-Length", String(size));
    return new Response(request.method === "HEAD" ? null : blob, { status: 200, headers: headers });
  }

  function serve(request, cacheKey) {
    return caches
      .open(CACHE_NAME)
      .then(function (cache) {
        return cache.match(cacheKey);
      })
      .then(function (cached) {
        if (!cached) return notFound();
        return cached.blob().then(function (blob) {
          return respond(request, blob);
        });
      })
      .catch(function () {
        return notFound();
      });
  }

  self.addEventListener("fetch", function (event) {
    var request = event.request;
    if (request.method !== "GET" && request.method !== "HEAD") return;
    var url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    var prefix = new URL(DOWNLOAD_DIR, self.registration.scope).pathname;
    if (url.pathname.indexOf(prefix) !== 0) return;
    var name = url.pathname.slice(prefix.length);
    if (!/^[^/]+\.pdf$/i.test(name)) return;
    event.respondWith(serve(request, url.origin + url.pathname));
  });
})();
