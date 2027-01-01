import { describe, expect, it } from 'vitest'
import type { AuditLogEntryContract } from '../../lib/contracts'
import {
  actionLabel,
  entityLabel,
  entitySingularLabel,
  formatAuditDayHeading,
  getAuditEventPresentation
} from '../../lib/domains/audit/presentation'

function makeLog(overrides: Partial<AuditLogEntryContract> = {}): AuditLogEntryContract {
  return {
    id: 1,
    actor_user_id: 1,
    actor_email: 'admin@plexus.es',
    action: 'user.create',
    entity_type: 'user',
    entity_id: '2',
    details: null,
    ip_address: '10.0.0.1',
    user_agent: 'vitest',
    created_at: '2026-06-15T10:30:00.000Z',
    ...overrides
  }
}

describe('audit presentation', () => {
  it('translates user.create with role label and positive tone', () => {
    const view = getAuditEventPresentation(
      makeLog({
        action: 'user.create',
        entity_type: 'user',
        entity_id: '42',
        details: JSON.stringify({ email: 'elena@plexus.es', role: 'user' })
      })
    )

    expect(view.title).toBe('Usuario creado')
    expect(view.tone).toBe('positive')
    expect(view.entityBadge).toBe('Usuario')
    expect(view.actorLabel).toBe('admin@plexus.es')
    expect(view.entityRef).toBe('Usuario #42')
    expect(view.entityHref).toBeNull()
    expect(view.targetSummary).toBe('elena@plexus.es · Alumno')
    expect(view.formattedTime).toMatch(/^\d{1,2}:\d{2}$/)
    expect(view.summary).toBe('Se dio de alta a elena@plexus.es con rol Alumno.')
    expect(view.fields).toEqual([
      { label: 'Correo', value: 'elena@plexus.es' },
      { label: 'Rol', value: 'Alumno' }
    ])
    expect(view.extraFields).toEqual([])
    expect(view.rawJson).toContain('"role": "user"')
    expect(view.searchableText).toContain('Alumno')
  })

  it('handles user.update_roadmap_access for full access, restricted roadmaps and empty access', () => {
    const full = getAuditEventPresentation(
      makeLog({
        action: 'user.update_roadmap_access',
        details: JSON.stringify({
          email: 'ana@plexus.es',
          can_view_all_roadmaps: true,
          roadmap_ids: []
        })
      })
    )
    expect(full.tone).toBe('info')
    expect(full.summary).toBe('Se concedió acceso a todos los roadmaps para ana@plexus.es.')
    expect(full.fields).toEqual([
      { label: 'Correo', value: 'ana@plexus.es' },
      { label: 'Acceso a roadmaps', value: 'Todos los roadmaps' }
    ])

    const restricted = getAuditEventPresentation(
      makeLog({
        action: 'user.update_roadmap_access',
        details: JSON.stringify({
          email: 'ana@plexus.es',
          can_view_all_roadmaps: false,
          roadmap_ids: [1, 4]
        })
      })
    )
    expect(restricted.targetSummary).toBe('ana@plexus.es · 2 roadmaps')
    expect(restricted.summary).toBe('Se restringió el acceso de ana@plexus.es a 2 roadmaps.')
    expect(restricted.fields).toEqual([
      { label: 'Correo', value: 'ana@plexus.es' },
      { label: 'Acceso a roadmaps', value: 'Solo seleccionados' },
      { label: 'Roadmaps asignados', value: '#1, #4' }
    ])
    expect(restricted.extraFields).toEqual([
      { label: 'Roadmaps asignados', value: '#1, #4' }
    ])

    const empty = getAuditEventPresentation(
      makeLog({
        action: 'user.update_roadmap_access',
        details: JSON.stringify({
          email: 'ana@plexus.es',
          can_view_all_roadmaps: false,
          roadmap_ids: []
        })
      })
    )
    expect(empty.summary).toBe('Se retiró el acceso a roadmaps específicos de ana@plexus.es.')
    expect(empty.fields).toContainEqual({ label: 'Roadmaps asignados', value: 'Ninguno' })
  })

  it('maps evidence.review verdicts to Spanish labels and semantic tones', () => {
    const approved = getAuditEventPresentation(
      makeLog({
        action: 'evidence.review',
        entity_type: 'evidence',
        entity_id: '9',
        details: JSON.stringify({
          user_id: 5,
          module_id: 12,
          previous_review_status: null,
          review_status: 'aprobado',
          admin_comment: 'Muy buen trabajo.'
        })
      })
    )

    expect(approved.tone).toBe('positive')
    expect(approved.targetSummary).toBe('Aprobado · Alumno #5 · Módulo #12')
    expect(approved.summary).toBe('Revisión marcada como «Aprobado» del alumno #5 en el módulo #12.')
    expect(approved.fields).toEqual([
      { label: 'Módulo', value: '#12' },
      { label: 'Alumno', value: '#5' },
      { label: 'Estado anterior', value: 'Sin revisar' },
      { label: 'Veredicto', value: 'Aprobado' },
      { label: 'Comentario', value: 'Muy buen trabajo.' }
    ])
    expect(approved.extraFields).toEqual([
      { label: 'Estado anterior', value: 'Sin revisar' },
      { label: 'Comentario', value: 'Muy buen trabajo.' }
    ])

    const changes = getAuditEventPresentation(
      makeLog({
        action: 'evidence.review',
        entity_type: 'evidence',
        details: JSON.stringify({
          user_id: 5,
          module_id: 12,
          previous_review_status: 'pendiente',
          review_status: 'requiere_cambios'
        })
      })
    )
    expect(changes.tone).toBe('warning')
    expect(changes.fields).toContainEqual({ label: 'Estado anterior', value: 'Pendiente' })
    expect(changes.fields).toContainEqual({ label: 'Veredicto', value: 'Requiere cambios' })

    const pending = getAuditEventPresentation(
      makeLog({
        action: 'evidence.review',
        entity_type: 'evidence',
        details: JSON.stringify({ review_status: 'pendiente' })
      })
    )
    expect(pending.tone).toBe('info')
  })

  it('builds entity links for active roadmaps/modules and omits links on delete', () => {
    const roadmapUpdate = getAuditEventPresentation(
      makeLog({
        action: 'roadmap.update',
        entity_type: 'roadmap',
        entity_id: '7',
        details: JSON.stringify({ title: 'AWS Cloud', category: 'Cloud', topics: ['IAM', 'S3'] })
      })
    )
    expect(roadmapUpdate.entityHref).toBe('/roadmaps/7')
    expect(roadmapUpdate.summary).toBe('Se editó el roadmap «AWS Cloud».')
    expect(roadmapUpdate.fields).toEqual([
      { label: 'Título', value: 'AWS Cloud' },
      { label: 'Categoría', value: 'Cloud' },
      { label: 'Temas', value: 'IAM, S3' }
    ])
    expect(roadmapUpdate.extraFields).toEqual([
      { label: 'Temas', value: 'IAM, S3' }
    ])

    const moduleCreate = getAuditEventPresentation(
      makeLog({
        action: 'module.create',
        entity_type: 'module',
        entity_id: '4',
        details: JSON.stringify({ title: 'Redes', roadmap_id: 7, level: 'beginner' })
      })
    )
    expect(moduleCreate.entityHref).toBe('/modules/4')
    expect(moduleCreate.fields).toContainEqual({ label: 'Nivel', value: 'Inicial' })
    expect(moduleCreate.extraFields).toEqual([{ label: 'Roadmap', value: '#7' }])

    const moduleDelete = getAuditEventPresentation(
      makeLog({
        action: 'module.delete',
        entity_type: 'module',
        entity_id: '4',
        details: JSON.stringify({ title: 'Redes', roadmap_id: 7 })
      })
    )
    expect(moduleDelete.tone).toBe('danger')
    expect(moduleDelete.entityHref).toBeNull()
  })

  it('handles roadmap imports, lesson updates, plain text details and unknown keys cleanly', () => {
    const imported = getAuditEventPresentation(
      makeLog({
        action: 'roadmap.import_update',
        entity_type: 'roadmap',
        entity_id: '3',
        details: JSON.stringify({
          title: 'Kubernetes',
          modules: 6,
          created_modules: 2,
          updated_modules: 4
        })
      })
    )
    expect(imported.tone).toBe('info')
    expect(imported.summary).toBe('Se actualizó por JSON el roadmap «Kubernetes» (2 módulos creados, 4 actualizados).')

    const lessonUpdate = getAuditEventPresentation(
      makeLog({
        action: 'lesson.update',
        entity_type: 'lesson',
        entity_id: '15',
        details: JSON.stringify({ title: 'Intro', completed: true, extra_flag: 'custom' })
      })
    )
    expect(lessonUpdate.summary).toBe('Se editó la lección «Intro» (marcada como completada).')
    expect(lessonUpdate.fields).toContainEqual({ label: 'Completada', value: 'Sí' })
    expect(lessonUpdate.fields).toContainEqual({ label: 'extra flag', value: 'custom' })

    const plainText = getAuditEventPresentation(
      makeLog({
        actor_email: null,
        action: 'roadmap.seed',
        entity_type: 'roadmap',
        entity_id: null,
        details: 'seed automatico inicial'
      })
    )
    expect(plainText.title).toBe('roadmap seed')
    expect(plainText.tone).toBe('neutral')
    expect(plainText.actorLabel).toBe('Sistema')
    expect(plainText.entityRef).toBe('Roadmap')
    expect(plainText.plainDetails).toBe('seed automatico inicial')
    expect(plainText.rawJson).toBeNull()

    expect(entityLabel('user')).toBe('Usuarios')
    expect(entitySingularLabel('evidence')).toBe('Evidencia')
    expect(actionLabel('user.deactivate')).toBe('Usuario desactivado')
  })

  it('formats day headings as plain formatted dates with invalid fallback', () => {
    const juneHeading = formatAuditDayHeading('2026-06-15')
    expect(juneHeading).not.toMatch(/Hoy|Ayer/)
    expect(juneHeading).toContain('2026')
    const decHeading = formatAuditDayHeading('2026-12-02')
    expect(decHeading).not.toMatch(/Hoy|Ayer/)
    expect(decHeading).toContain('2026')
    expect(formatAuditDayHeading('unknown')).toBe('Fecha desconocida')
  })

  it('presents mentor creation, role changes and mentor assignments in Spanish', () => {
    const createdMentor = getAuditEventPresentation(
      makeLog({
        action: 'user.create',
        details: JSON.stringify({ email: 'mentor@plexus.es', role: 'mentor' })
      })
    )
    expect(createdMentor.summary).toBe('Se dio de alta a mentor@plexus.es con rol Mentor.')
    expect(createdMentor.targetSummary).toBe('mentor@plexus.es · Mentor')

    const roleUpdated = getAuditEventPresentation(
      makeLog({
        action: 'user.update_role',
        details: JSON.stringify({
          email: 'mentor@plexus.es',
          previous_role: 'user',
          role: 'mentor'
        })
      })
    )
    expect(roleUpdated.title).toBe('Rol actualizado')
    expect(roleUpdated.tone).toBe('info')
    expect(roleUpdated.summary).toBe('Se cambió el rol de mentor@plexus.es de Alumno a Mentor y se cerraron sus sesiones.')
    expect(roleUpdated.targetSummary).toBe('mentor@plexus.es · Alumno → Mentor')
    expect(roleUpdated.fields).toEqual([
      { label: 'Correo', value: 'mentor@plexus.es' },
      { label: 'Rol', value: 'Mentor' },
      { label: 'Rol anterior', value: 'Alumno' }
    ])

    const roadmapsAssigned = getAuditEventPresentation(
      makeLog({
        action: 'mentor.update_roadmaps',
        details: JSON.stringify({ email: 'mentor@plexus.es', roadmap_ids: [1, 3] })
      })
    )
    expect(roadmapsAssigned.title).toBe('Roadmaps de mentor actualizados')
    expect(roadmapsAssigned.summary).toBe('Se asignaron 2 roadmaps al mentor mentor@plexus.es.')
    expect(roadmapsAssigned.targetSummary).toBe('mentor@plexus.es · 2 roadmaps')
    expect(roadmapsAssigned.fields).toContainEqual({ label: 'Roadmaps asignados', value: '#1, #3' })

    const studentsCleared = getAuditEventPresentation(
      makeLog({
        action: 'mentor.update_students',
        details: JSON.stringify({ email: 'mentor@plexus.es', student_ids: [] })
      })
    )
    expect(studentsCleared.title).toBe('Alumnos de mentor actualizados')
    expect(studentsCleared.summary).toBe('Se retiraron los alumnos asignados al mentor mentor@plexus.es.')
    expect(studentsCleared.targetSummary).toBe('mentor@plexus.es · Sin alumnos')
    expect(studentsCleared.fields).toContainEqual({ label: 'Alumnos asignados', value: 'Ninguno' })
  })

  it('shows names instead of ids when a lookup is given, keeping "#id" for unknown ones', () => {
    const names = {
      users: new Map([[4, 'Ana García'], [5, 'Carlos López']]),
      roadmaps: new Map([[2, 'Roadmap IA']]),
      courses: new Map([[7, 'Seguridad Cloud']])
    }

    const students = getAuditEventPresentation(
      makeLog({
        action: 'mentor.update_students',
        details: JSON.stringify({
          email: 'mentor@plexus.es',
          student_ids: [4, 99],
          released_subgroup_memberships: [
            { group_id: 2, group_name: 'Prácticas IA', user_id: 5, roadmap_ids: [2], course_ids: [], access_preserved: true }
          ]
        })
      }),
      names
    )
    expect(students.fields).toContainEqual({ label: 'Alumnos asignados', value: 'Ana García, #99' })
    expect(students.fields.map(field => field.value)).toContain(
      'Carlos López de «Prácticas IA» (conserva Roadmap IA como acceso directo)'
    )

    const groupCreated = getAuditEventPresentation(
      makeLog({
        action: 'group.create',
        entity_type: 'group',
        entity_id: '2',
        details: JSON.stringify({ name: 'Prácticas IA', scope: 'mentor', member_ids: [5], mentor_ids: [4], roadmap_ids: [2], course_ids: [7] })
      }),
      names
    )
    const values = groupCreated.fields.map(field => `${field.label}: ${field.value}`)
    expect(values).toEqual(expect.arrayContaining([
      'Alumnos: Carlos López',
      'Mentores: Ana García',
      'Roadmaps asignados: Roadmap IA',
      'Cursos SCORM: Seguridad Cloud'
    ]))
    expect(groupCreated.entityHref).toBe('/admin/groups?group=2')

    // Without a lookup the ids are shown as before
    const plain = getAuditEventPresentation(
      makeLog({ action: 'mentor.update_students', details: JSON.stringify({ email: 'm@plexus.es', student_ids: [4] }) })
    )
    expect(plain.fields).toContainEqual({ label: 'Alumnos asignados', value: '#4' })
  })

  it('formats roadmap_access and roadmap_assignments windows without [object Object] and translates capstone and report.export', () => {
    const names = {
      users: new Map([[5, 'Elena Martínez']]),
      roadmaps: new Map([[1, 'Roadmap AWS'], [2, 'Roadmap DevOps']]),
      courses: new Map<number, string>()
    }

    const groupCreated = getAuditEventPresentation(
      makeLog({
        action: 'group.create',
        entity_type: 'group',
        entity_id: '9',
        details: JSON.stringify({
          name: 'QA-Vigencia-Base',
          scope: 'admin',
          member_ids: [5],
          roadmap_assignments: [
            { roadmap_id: 1, starts_at: '2026-12-24T00:00:00.000Z', expires_at: '2027-01-18T23:59:59.999Z' },
            { roadmap_id: 2, starts_at: null, expires_at: null }
          ]
        })
      }),
      names
    )

    expect(groupCreated.targetSummary).toBe('QA-Vigencia-Base · 1 alumno · 2 roadmaps')
    expect(groupCreated.rawJson).not.toContain('[object Object]')
    expect(groupCreated.fields).toContainEqual({
      label: 'Roadmaps del grupo (vigencia)',
      value: 'Roadmap AWS (24/12/2026 – 18/01/2027); Roadmap DevOps (sin límite)'
    })

    const accessUpdated = getAuditEventPresentation(
      makeLog({
        action: 'user.update_roadmap_access',
        entity_type: 'user',
        entity_id: '5',
        details: JSON.stringify({
          email: 'elena@plexus.es',
          can_view_all_roadmaps: false,
          roadmap_access: [
            { roadmap_id: 1, starts_at: '2026-12-30T00:00:00.000Z', expires_at: null },
            { roadmap_id: 2, starts_at: null, expires_at: '2027-01-28T23:59:59.999Z' }
          ]
        })
      }),
      names
    )
    expect(accessUpdated.fields).toContainEqual({
      label: 'Acceso a roadmaps (vigencia)',
      value: 'Roadmap AWS (desde 30/12/2026); Roadmap DevOps (hasta 28/01/2027)'
    })

    const capstone = getAuditEventPresentation(
      makeLog({
        action: 'module.create',
        entity_type: 'module',
        entity_id: '12',
        details: JSON.stringify({ title: 'TFG', level: 'capstone' })
      })
    )
    expect(capstone.fields).toContainEqual({ label: 'Nivel', value: 'Proyecto final' })

    expect(entityLabel('report')).toBe('Reportes')
    expect(entitySingularLabel('report')).toBe('Reporte')
    expect(actionLabel('report.export')).toBe('Reporte exportado')

    const scormNames = {
      users: new Map([[5, 'Elena Martínez']]),
      roadmaps: new Map<number, string>(),
      courses: new Map([[7, 'Igualdad Corporativa']])
    }
    const courseUpdated = getAuditEventPresentation(
      makeLog({
        action: 'course.update',
        entity_type: 'course',
        entity_id: '7',
        details: JSON.stringify({
          title: 'Igualdad Corporativa',
          starts_at: '2026-12-01T00:00:00.000Z',
          expires_at: '2027-01-31T23:59:59.999Z',
          assigned_user_access: [
            { user_id: 5, starts_at: '2026-12-01T00:00:00.000Z', expires_at: '2027-02-15T23:59:59.999Z' }
          ]
        })
      }),
      scormNames
    )
    expect(courseUpdated.fields).toContainEqual({ label: 'Disponible desde', value: '01/12/2026' })
    expect(courseUpdated.fields).toContainEqual({ label: 'Caduca el', value: '31/01/2027' })
    expect(courseUpdated.fields).toContainEqual({
      label: 'Usuarios asignados (vigencia)',
      value: 'Elena Martínez (01/12/2026 – 15/02/2027)'
    })

    const groupWithCourseWindow = getAuditEventPresentation(
      makeLog({
        action: 'group.create',
        entity_type: 'group',
        entity_id: '3',
        details: JSON.stringify({
          name: 'Cohorte SCORM',
          course_assignments: [
            { course_id: 7, starts_at: null, expires_at: '2027-03-01T23:59:59.999Z' }
          ]
        })
      }),
      scormNames
    )
    expect(groupWithCourseWindow.fields).toContainEqual({
      label: 'Cursos SCORM del grupo (vigencia)',
      value: 'Igualdad Corporativa (hasta 01/03/2027)'
    })
  })

  it('covers remaining action summaries, target summaries, field formatters and fallbacks', () => {
    const names = {
      users: new Map([[4, 'Ana'], [5, 'Carlos']]),
      roadmaps: new Map([[1, 'AWS']]),
      courses: new Map([[7, 'Igualdad']])
    }

    expect(entityLabel('')).toBe('Otro')
    expect(entityLabel('custom_entity')).toBe('Custom_entity')
    expect(entitySingularLabel('')).toBe('Otro')
    expect(entitySingularLabel('custom_entity')).toBe('Custom_entity')

    const entries: Array<[Partial<AuditLogEntryContract>, string | null, string]> = [
      [{ action: 'auth.setup_admin', details: '{}' }, 'positive', 'Se completó el setup inicial del administrador.'],
      [{ action: 'auth.setup_admin', details: JSON.stringify({ email: 'root@plexus.es' }) }, 'positive', 'Se creó la cuenta administradora inicial (root@plexus.es).'],
      [{ action: 'user.create', details: JSON.stringify({ email: 'a@b.es' }) }, 'positive', 'Se dio de alta la cuenta de a@b.es.'],
      [{ action: 'user.activate', details: '{}' }, 'positive', 'Se reactivó la cuenta de usuario.'],
      [{ action: 'user.deactivate', details: '{}' }, 'danger', 'Se desactivó la cuenta de usuario.'],
      [{ action: 'user.reset_password', details: '{}' }, 'warning', 'Se restableció la contraseña del usuario.'],
      [{ action: 'user.update_role', details: JSON.stringify({ role: 'admin' }) }, 'info', 'Se actualizó el rol de el usuario a Administrador.'],
      [{ action: 'user.update_role', details: '{}' }, 'info', 'Se actualizó el rol de el usuario.'],
      [{ action: 'mentor.update_roadmaps', details: JSON.stringify({ roadmap_ids: [1] }) }, 'info', 'Se asignaron 1 roadmap al mentor el mentor.'],
      [{ action: 'mentor.update_students', details: JSON.stringify({ student_ids: [4] }) }, 'info', 'Se asignaron 1 alumno al mentor el mentor.'],
      [{ action: 'user.update_roadmap_access', details: '{}' }, 'info', 'Se actualizó el acceso a roadmaps de el usuario.'],
      [{ action: 'roadmap.create', details: '{}' }, 'positive', 'Se creó un nuevo roadmap.'],
      [{ action: 'roadmap.update', details: '{}' }, 'info', 'Se editó el roadmap.'],
      [{ action: 'roadmap.delete', details: '{}' }, 'danger', 'Se eliminó el roadmap.'],
      [{ action: 'roadmap.seed_added', details: JSON.stringify({ title: 'Cloud' }) }, 'neutral', 'Se añadió al catálogo el roadmap incluido «Cloud».'],
      [{ action: 'roadmap.import_create', details: JSON.stringify({ title: 'K8s', modules: 3 }) }, 'positive', 'Se importó el nuevo roadmap «K8s» con 3 módulos.'],
      [{ action: 'roadmap.import_create', details: JSON.stringify({ title: 'K8s' }) }, 'positive', 'Se importó el nuevo roadmap «K8s».'],
      [{ action: 'roadmap.import_update', details: '{}' }, 'info', 'Se actualizó un roadmap por JSON.'],
      [{ action: 'module.create', details: '{}' }, 'positive', 'Se añadió un nuevo módulo.'],
      [{ action: 'module.update', details: '{}' }, 'info', 'Se actualizó el módulo.'],
      [{ action: 'module.delete', details: '{}' }, 'danger', 'Se eliminó el módulo.'],
      [{ action: 'lesson.create', details: '{}' }, 'positive', 'Se añadió una nueva lección.'],
      [{ action: 'lesson.update', details: JSON.stringify({ title: 'L1', completed: false }) }, 'info', 'Se editó la lección «L1» (marcada como pendiente).'],
      [{ action: 'lesson.update', details: '{}' }, 'info', 'Se editó la lección.'],
      [{ action: 'lesson.delete', details: '{}' }, 'danger', 'Se eliminó la lección.'],
      [{ action: 'lesson.content_update', details: JSON.stringify({ title: 'L1', change: 'added', chars_before: 0, chars_after: 100 }) }, 'info', 'Se añadió el material de estudio de la lección «L1» (0 → 100 caracteres).'],
      [{ action: 'lesson.content_update', details: JSON.stringify({ change: 'removed' }) }, 'warning', 'Se eliminó el material de estudio de una lección.'],
      [{ action: 'evidence.review', details: '{}' }, 'info', 'Se revisó la entrega.'],
      [{ action: 'course.import', entity_type: 'course', entity_id: '7', details: JSON.stringify({ title: 'Igualdad', scorm_version: '1.2' }) }, 'positive', 'Se importó el curso «Igualdad» (SCORM 1.2).'],
      [{ action: 'course.import', details: '{}' }, 'positive', 'Se importó un nuevo curso SCORM.'],
      [{ action: 'course.update', details: '{}' }, 'info', 'Se actualizó un curso SCORM.'],
      [{ action: 'course.delete', details: '{}' }, 'danger', 'Se eliminó un curso SCORM.'],
      [{ action: 'group.create', details: '{}' }, 'positive', 'Se creó un nuevo grupo.'],
      [{ action: 'group.update', details: '{}' }, 'info', 'Se actualizó un grupo.'],
      [{ action: 'group.delete', details: '{}' }, 'danger', 'Se eliminó un grupo.'],
      [{ action: 'report.export', details: JSON.stringify({ report_type: 'user_summary', format: 'csv', total_rows: 1 }) }, 'info', 'Se exportó el reporte «user_summary» en formato CSV (1 registro).']
    ]

    for (const [overrides, expectedTone, expectedSummary] of entries) {
      const view = getAuditEventPresentation(makeLog(overrides), names)
      expect(view.tone).toBe(expectedTone)
      expect(view.summary).toBe(expectedSummary)
    }

    const richGroup = getAuditEventPresentation(
      makeLog({
        action: 'group.update',
        entity_type: 'group',
        entity_id: '5',
        details: JSON.stringify({
          name: 'G1',
          member_ids: [4, 5],
          mentor_ids: [],
          course_ids: [],
          roadmap_ids: [1],
          converted_groups_to_admin: [{ name: 'Sub', member_ids: [4] }],
          released_subgroup_memberships: [
            { user_id: 5, group_name: 'Sub2', roadmap_ids: [1], access_preserved: false }
          ],
          released_subgroup_roadmaps: [
            { roadmap_id: 1, group_name: 'Sub3', preserved_for_user_ids: [4] }
          ],
          topics: [],
          tags: ['a', 'b'],
          enabled: false,
          meta: { nested: true },
          previous_content: 'hidden markdown',
          roadmap_access: ['raw'],
          assigned_user_access: [],
          course_assignments: ['raw-course', { course_id: 7, starts_at: '2026-01-01', expires_at: null }],
          expires_at: 'not-a-date',
          change: 'custom_change'
        })
      }),
      names
    )

    expect(richGroup.targetSummary).toBe('G1 · 2 alumnos · 1 roadmap')
    expect(richGroup.fields.map(f => f.label)).not.toContain('Contenido anterior')
    expect(richGroup.fields).toContainEqual({ label: 'tags', value: 'a, b' })
    expect(richGroup.fields).toContainEqual({ label: 'enabled', value: 'No' })
    expect(richGroup.fields).toContainEqual({ label: 'meta', value: '{"nested":true}' })
    expect(richGroup.fields).toContainEqual({ label: 'Caduca el', value: 'not-a-date' })
    expect(richGroup.fields).toContainEqual({ label: 'Cambio', value: 'custom_change' })
    expect(richGroup.fields).toContainEqual({ label: 'Usuarios asignados (vigencia)', value: 'Ninguno' })
    expect(richGroup.fields).toContainEqual({ label: 'Cursos SCORM del grupo (vigencia)', value: 'raw-course; Igualdad (desde 01/01/2026)' })

    const arrayDetails = getAuditEventPresentation(makeLog({ action: 'custom.event', details: '[1,2]' }))
    expect(arrayDetails.plainDetails).toBe('1,2')
    const whitespaceDetails = getAuditEventPresentation(makeLog({ action: 'custom.event', details: '   ' }))
    expect(whitespaceDetails.plainDetails).toBeNull()
  })
})
