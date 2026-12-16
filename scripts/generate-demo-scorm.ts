import { promises as fs } from 'node:fs'
import path from 'node:path'
import { buildZipBuffer } from '../lib/domains/courses/zip'

const DEMO_MANIFEST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="cantera-demo-igualdad-2026" version="1.0"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata>
    <schema>ADL SCORM</schema>
    <schemaversion>1.2</schemaversion>
  </metadata>
  <organizations default="ORG-IGUALDAD">
    <organization identifier="ORG-IGUALDAD">
      <title>Igualdad, Diversidad y Entorno Seguro</title>
      <item identifier="ITEM-1" identifierref="RES-1">
        <title>Curso completo</title>
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="RES-1" type="webcontent" adlcp:scormtype="sco" href="index.html">
      <file href="index.html" />
    </resource>
  </resources>
</manifest>`

const DEMO_INDEX_HTML = `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Igualdad, Diversidad y Entorno Seguro</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #f8fafc; color: #0f172a; min-height: 100vh; display: flex; flex-direction: column; }
    header { background: #0f172a; color: #fff; padding: 18px 28px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    header h1 { margin: 0; font-size: 1.1rem; }
    .meta { font-size: 0.85rem; color: #cbd5e1; }
    main { flex: 1; max-width: 820px; width: 100%; margin: 28px auto; padding: 0 20px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 28px; box-shadow: 0 1px 3px rgba(15,23,42,.06); }
    .pill { display: inline-block; font-size: 0.75rem; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    h2 { margin: 14px 0 10px; font-size: 1.45rem; }
    p, li { line-height: 1.65; color: #334155; }
    ul { padding-left: 20px; }
    .steps { display: flex; gap: 8px; margin-bottom: 18px; }
    .step { flex: 1; height: 6px; border-radius: 999px; background: #e2e8f0; }
    .step.done { background: #0284c7; }
    .question { margin-top: 18px; padding: 16px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
    .question p { margin: 0 0 10px; font-weight: 600; color: #0f172a; }
    .opt { display: flex; align-items: center; gap: 8px; margin: 6px 0; cursor: pointer; font-size: 0.95rem; }
    .actions { display: flex; justify-content: space-between; align-items: center; margin-top: 24px; gap: 12px; }
    button { border: 0; border-radius: 8px; padding: 10px 18px; font-weight: 600; font-size: 0.9rem; cursor: pointer; }
    .btn-secondary { background: #e2e8f0; color: #0f172a; }
    .btn-primary { background: #0f172a; color: #fff; }
    .btn-primary:hover { background: #334155; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .result { margin-top: 16px; padding: 16px; border-radius: 8px; font-weight: 500; }
    .result.ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
    .result.ko { background: #fff1f2; border: 1px solid #fecdd3; color: #9f1239; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Igualdad, Diversidad y Entorno Seguro</h1>
      <div id="greeting" class="meta">Cargando alumno…</div>
    </div>
    <div id="scorm-badge" class="meta">SCORM 1.2 conectado</div>
  </header>

  <main>
    <div class="card">
      <div class="steps" id="steps"></div>
      <div id="slide-content"></div>
      <div class="actions">
        <button id="prev-btn" class="btn-secondary" type="button">Anterior</button>
        <button id="next-btn" class="btn-primary" type="button">Siguiente</button>
      </div>
    </div>
  </main>

  <script>
    (function () {
      function findApi(win) {
        var attempts = 0;
        while (win && attempts < 10) {
          if (win.API) return win.API;
          if (win.parent === win) break;
          win = win.parent;
          attempts++;
        }
        return null;
      }

      var api = findApi(window);
      var startedAt = Date.now();
      var currentSlide = 0;
      var answers = {};
      var quizSubmitted = false;
      var submissionCount = 0;
      var lastSubmittedAt = '';
      var validationError = '';
      var quizLocked = false;
      var finished = false;

      if (api) {
        api.LMSInitialize('');
        var learner = api.LMSGetValue('cmi.core.student_name') || 'Compañero/a';
        document.getElementById('greeting').textContent = 'Alumno/a: ' + learner;

        var savedLocation = api.LMSGetValue('cmi.core.lesson_location');
        var savedSuspend = api.LMSGetValue('cmi.suspend_data');
        var savedMode = api.LMSGetValue('cmi.core.lesson_mode');
        var savedStatus = api.LMSGetValue('cmi.core.lesson_status');
        var savedScore = Number(api.LMSGetValue('cmi.core.score.raw'));

        if (savedLocation && !isNaN(Number(savedLocation))) {
          currentSlide = Math.max(0, Math.min(3, Number(savedLocation)));
        }
        if (savedSuspend) {
          try {
            var parsed = JSON.parse(savedSuspend);
            if (parsed && parsed.answers) answers = parsed.answers;
            if (parsed && parsed.quizSubmitted) quizSubmitted = Boolean(parsed.quizSubmitted);
            if (parsed && typeof parsed.submissionCount === 'number') submissionCount = parsed.submissionCount;
            if (parsed && typeof parsed.lastSubmittedAt === 'string') lastSubmittedAt = parsed.lastSubmittedAt;
            if (parsed && parsed.quizLocked) quizLocked = true;
          } catch (e) {}
        }
        if (savedMode === 'review' || ((savedStatus === 'passed' || savedStatus === 'completed') && !isNaN(savedScore) && savedScore >= 100)) {
          quizLocked = true;
          quizSubmitted = true;
        }
        if (quizLocked) {
          document.getElementById('scorm-badge').textContent = 'Completado 100/100 · Solo lectura';
        }
      } else {
        document.getElementById('scorm-badge').textContent = 'Modo vista local (sin LMS)';
      }

      function finishSessionOnce() {
        if (!api || finished) return;
        finished = true;
        api.LMSFinish('');
      }
      window.addEventListener('pagehide', finishSessionOnce);
      window.addEventListener('beforeunload', finishSessionOnce);

      function formatSessionTime(ms) {
        var total = Math.max(1, Math.round(ms / 1000));
        var h = Math.floor(total / 3600);
        var m = Math.floor((total % 3600) / 60);
        var s = total % 60;
        return String(h).padStart(4, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.00';
      }

      function saveProgress(status, rawScore, allowFinalLockedCommit) {
        if (!api || finished) return;
        if (quizLocked && !allowFinalLockedCommit) return;
        api.LMSSetValue('cmi.core.lesson_location', String(currentSlide));
        api.LMSSetValue('cmi.suspend_data', JSON.stringify({
          answers: answers,
          quizSubmitted: quizSubmitted,
          submissionCount: submissionCount,
          lastSubmittedAt: lastSubmittedAt,
          quizLocked: quizLocked
        }));
        api.LMSSetValue('cmi.progress_measure', String(Number(((currentSlide + 1) / 4).toFixed(2))));
        if (status) api.LMSSetValue('cmi.core.lesson_status', status);
        if (typeof rawScore === 'number') {
          api.LMSSetValue('cmi.core.score.min', '0');
          api.LMSSetValue('cmi.core.score.max', '100');
          api.LMSSetValue('cmi.core.score.raw', String(rawScore));
        }
        api.LMSSetValue('cmi.core.session_time', formatSessionTime(Date.now() - startedAt));
        api.LMSCommit('');
      }

      var questions = [
        {
          id: 'q1',
          prompt: '1. ¿Qué debe prevalecer en cualquier proceso de selección o promoción interna?',
          options: [
            { value: 'a', label: 'Criterios objetivos de mérito, capacidad y desempeño.' },
            { value: 'b', label: 'Preferencias personales informales.' }
          ],
          correct: 'a'
        },
        {
          id: 'q2',
          prompt: '2. ¿Cómo se recomienda redactar comunicaciones y ofertas internas?',
          options: [
            { value: 'a', label: 'Usando lenguaje neutro, claro e inclusivo.' },
            { value: 'b', label: 'Manteniendo fórmulas excluyentes por costumbre.' }
          ],
          correct: 'a'
        },
        {
          id: 'q3',
          prompt: '3. Si presencias una situación de acoso o trato discriminatorio, ¿qué debes hacer?',
          options: [
            { value: 'a', label: 'Ignorarla si no te afecta directamente.' },
            { value: 'b', label: 'Reportarla por los canales confidenciales establecidos por RRHH.' }
          ],
          correct: 'b'
        }
      ];

      function computeScore() {
        var hits = 0;
        questions.forEach(function (q) {
          if (answers[q.id] === q.correct) hits++;
        });
        return Math.round((hits / questions.length) * 100);
      }

      function render() {
        var stepsEl = document.getElementById('steps');
        stepsEl.innerHTML = '';
        for (var i = 0; i < 4; i++) {
          var div = document.createElement('div');
          div.className = 'step' + (i <= currentSlide ? ' done' : '');
          stepsEl.appendChild(div);
        }

        var content = document.getElementById('slide-content');
        var prevBtn = document.getElementById('prev-btn');
        var nextBtn = document.getElementById('next-btn');
        prevBtn.disabled = currentSlide === 0;

        if (currentSlide === 0) {
          content.innerHTML =
            '<span class="pill">Unidad 1 de 4 · Principios básicos</span>' +
            '<h2>Igualdad de oportunidades en el entorno laboral</h2>' +
            '<p>La igualdad efectiva garantiza que todas las personas tengan las mismas oportunidades de acceso, formación, desarrollo profesional y promoción en la empresa.</p>' +
            '<ul>' +
              '<li>Transparencia en procesos de selección y evaluación del desempeño.</li>' +
              '<li>Corresponsabilidad y conciliación de la vida laboral y personal.</li>' +
              '<li>Tolerancia cero frente a cualquier sesgo o discriminación.</li>' +
            '</ul>';
          nextBtn.textContent = 'Siguiente';
          nextBtn.style.display = 'inline-block';
          saveProgress(quizSubmitted ? undefined : 'incomplete');
        } else if (currentSlide === 1) {
          content.innerHTML =
            '<span class="pill">Unidad 2 de 4 · Comunicación inclusiva</span>' +
            '<h2>Lenguaje respetuoso y trabajo en equipo</h2>' +
            '<p>Nuestra forma de comunicarnos construye cultura. En documentos, reuniones y ofertas internas debemos emplear un lenguaje profesional e inclusivo.</p>' +
            '<ul>' +
              '<li>Evita expresiones o suposiciones basadas en estereotipos.</li>' +
              '<li>Fomenta la participación equitativa en reuniones técnicas y de proyecto.</li>' +
              '<li>Usa los canales corporativos con respeto y claridad.</li>' +
            '</ul>';
          nextBtn.textContent = 'Siguiente';
          nextBtn.style.display = 'inline-block';
          saveProgress(quizSubmitted ? undefined : 'incomplete');
        } else if (currentSlide === 2) {
          content.innerHTML =
            '<span class="pill">Unidad 3 de 4 · Prevención y canal de ayuda</span>' +
            '<h2>Protocolo frente al acoso y canal confidencial</h2>' +
            '<p>Todas las personas tienen derecho a trabajar en un entorno seguro y libre de intimidación. Ante cualquier incidencia, la empresa dispone de un protocolo confidencial gestionado por RRHH.</p>' +
            '<ul>' +
              '<li>Actuación rápida, confidencial y con garantías para todas las partes.</li>' +
              '<li>Protección frente a represalias a quien comunica de buena fe.</li>' +
            '</ul>';
          nextBtn.textContent = 'Ir a la evaluación';
          nextBtn.style.display = 'inline-block';
          saveProgress(quizSubmitted ? undefined : 'incomplete');
        } else {
          var html =
            '<span class="pill">Unidad 4 de 4 · Evaluación final</span>' +
            '<h2>Comprueba lo aprendido</h2>' +
            '<p>Responde a las 3 preguntas para registrar tu finalización en la plataforma (necesitas al menos 67 puntos sobre 100).</p>';

          questions.forEach(function (q) {
            html += '<div class="question"><p>' + q.prompt + '</p>';
            q.options.forEach(function (opt) {
              var checked = answers[q.id] === opt.value ? ' checked' : '';
              var disabledAttr = quizLocked ? ' disabled' : '';
              html +=
                '<label class="opt">' +
                  '<input type="radio" name="' + q.id + '" value="' + opt.value + '"' + checked + disabledAttr + ' /> ' +
                  '<span>' + opt.label + '</span>' +
                '</label>';
            });
            html += '</div>';
          });

          if (validationError) {
            html += '<div class="result ko">' + validationError + '</div>';
          }

          if (quizSubmitted) {
            var score = computeScore();
            var passed = score >= 67;
            var metaLine = submissionCount > 0
              ? '<div style="margin-top:6px;font-size:0.85rem;opacity:0.9;">Intento #' + submissionCount + (lastSubmittedAt ? ' · Enviado a las ' + lastSubmittedAt : '') + '</div>'
              : '';
            html +=
              '<div class="result ' + (passed ? 'ok' : 'ko') + '">' +
                (quizLocked
                  ? '¡Enhorabuena! Has completado la evaluación con 100 / 100 puntos. La entrega está finalizada y bloqueada en modo solo lectura.'
                  : passed
                    ? '¡Enhorabuena! Has superado el curso con ' + score + ' / 100 puntos. Puedes mejorar tu puntuación o finalizar.'
                    : 'Has obtenido ' + score + ' / 100 puntos. Revisa las respuestas y vuelve a intentarlo para superar el 67%.') +
                metaLine +
              '</div>';
          }

          content.innerHTML = html;
          if (!quizLocked) {
            questions.forEach(function (q) {
              var radios = content.querySelectorAll('input[name="' + q.id + '"]');
              radios.forEach(function (radio) {
                radio.addEventListener('change', function (ev) {
                  answers[q.id] = ev.target.value;
                });
              });
            });
          }

          if (quizLocked) {
            nextBtn.style.display = 'none';
          } else {
            nextBtn.textContent = quizSubmitted ? 'Reenviar evaluación' : 'Finalizar evaluación';
            nextBtn.style.display = 'inline-block';
          }
        }
      }

      document.getElementById('prev-btn').addEventListener('click', function () {
        if (currentSlide > 0) {
          validationError = '';
          currentSlide--;
          render();
        }
      });

      document.getElementById('next-btn').addEventListener('click', function () {
        if (currentSlide < 3) {
          currentSlide++;
          render();
          return;
        }
        if (quizLocked) {
          return;
        }
        var missing = questions.some(function (q) { return !answers[q.id]; });
        if (missing) {
          validationError = 'Responde a todas las preguntas antes de enviar la evaluación.';
          render();
          return;
        }
        validationError = '';
        quizSubmitted = true;
        submissionCount++;
        var now = new Date();
        lastSubmittedAt = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0') + ':' + String(now.getSeconds()).padStart(2, '0');
        var score = computeScore();
        var passed = score >= 67;
        var lockedNow = passed && score >= 100;
        if (lockedNow) {
          quizLocked = true;
          document.getElementById('scorm-badge').textContent = 'Completado 100/100 · Solo lectura';
        }
        saveProgress(passed ? 'passed' : 'failed', score, lockedNow);
        render();
      });

      render();
    })();
  </script>
</body>
</html>`

async function main() {
  const outPath = path.resolve(process.argv[2] || path.join(process.cwd(), 'data', 'scorm-demo-igualdad.zip'))
  await fs.mkdir(path.dirname(outPath), { recursive: true })
  const zip = buildZipBuffer([
    { path: 'imsmanifest.xml', data: DEMO_MANIFEST_XML },
    { path: 'index.html', data: DEMO_INDEX_HTML }
  ])
  await fs.writeFile(outPath, zip)
  console.log(`Demo SCORM 1.2 package generated at: ${outPath} (${zip.length} bytes)`)
}

main().catch((err) => {
  console.error('Could not generate demo SCORM package:', err)
  process.exit(1)
})
