import { z } from 'zod'
import {
  CmsError,
  defineCms,
  defineCollection,
  defineOp,
} from '@tanstack/cms-core'
import {
  commitDocument,
  queryDocuments,
  readDocument,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'

export function registerMembershipCourseCms(
  options: { dataDir?: string } = {},
) {
  /**
   * Seam S4: Enrolled students (`member:<id>`) are site members, never CMS
   * staff. They resolve to `null` for CMS staff auth so the canned admin
   * fails closed.
   */
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const actor = request.headers.get('x-actor')
      if (actor === 'staff:instructor') {
        return { id: 'inst-1', name: 'Course Instructor', role: 'admin' }
      }
      return null
    },
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: [
      defineCollection({
        name: 'lesson',
        label: 'Course Lessons',
        titleField: 'title',
        bodyField: 'body',
        fields: [
          {
            name: 'title',
            label: 'Lesson Title',
            type: 'text',
            required: true,
          },
          {
            name: 'order',
            label: 'Lesson Number',
            type: 'number',
            required: true,
          },
          {
            name: 'dripDayOffset',
            label: 'Drip Unlock Day Offset',
            type: 'number',
            defaultValue: 0,
          },
          {
            name: 'quizAnswer',
            label: 'Required Quiz Answer',
            type: 'text',
          },
          { name: 'body', label: 'Lesson Content', type: 'richtext' },
        ],
      }),
      defineCollection({
        name: 'enrolment',
        label: 'Member Course Enrolments',
        titleField: 'memberEmail',
        fields: [
          {
            name: 'memberEmail',
            label: 'Member Email',
            type: 'email',
            required: true,
          },
          {
            name: 'daysSinceEnrolment',
            label: 'Days Since Enrolment',
            type: 'number',
            defaultValue: 0,
          },
          {
            name: 'completedLessonIdsJson',
            label: 'Completed Lesson IDs JSON',
            type: 'textarea',
            defaultValue: '[]',
          },
          {
            name: 'certificateIssued',
            label: 'Certificate Issued',
            type: 'boolean',
            defaultValue: false,
          },
        ],
      }),
    ],
    ops: [
      defineOp({
        name: 'completeLessonAndQuiz',
        method: 'POST',
        access: 'public',
        description:
          'Advance per-member course progress state machine: verifies drip unlock, prerequisite lesson completion, and quiz answer, then issues a certificate when all lessons are finished.',
        input: z.object({
          enrolmentId: z.string(),
          lessonId: z.string(),
          submittedQuizAnswer: z.string().optional(),
        }),
        run: async (input) => {
          const enrolment = await readDocument('enrolment', input.enrolmentId)
          if (!enrolment) {
            throw new CmsError('Enrolment not found.', 'NOT_FOUND')
          }
          const lesson = await readDocument('lesson', input.lessonId)
          if (!lesson || !lesson.published) {
            throw new CmsError('Lesson not found.', 'NOT_FOUND')
          }

          const days = Number(enrolment.daysSinceEnrolment ?? 0)
          const dripDay = Number(lesson.dripDayOffset ?? 0)
          if (days < dripDay) {
            throw new CmsError(
              `Lesson is drip-locked until day ${dripDay} (currently day ${days}).`,
              'FORBIDDEN',
            )
          }

          const allLessons = await queryDocuments({
            collection: 'lesson',
            publishedOnly: true,
            limit: 100,
          })
          const completed = new Set<string>(
            JSON.parse(
              String(enrolment.completedLessonIdsJson ?? '[]'),
            ) as Array<string>,
          )

          // Prerequisite check: any lesson with a lower `order` must be completed first
          const lessonOrder = Number(lesson.order ?? 1)
          for (const item of allLessons.items) {
            if (
              Number(item.doc.order ?? 1) < lessonOrder &&
              !completed.has(item.id)
            ) {
              throw new CmsError(
                `Prerequisite lesson "${item.id}" must be completed first.`,
                'BAD_REQUEST',
              )
            }
          }

          if (
            lesson.quizAnswer &&
            input.submittedQuizAnswer !== String(lesson.quizAnswer)
          ) {
            throw new CmsError('Incorrect quiz answer.', 'BAD_REQUEST')
          }

          completed.add(input.lessonId)
          const completedList = [...completed]
          const certificateIssued =
            allLessons.items.length > 0 &&
            allLessons.items.every((l) => completed.has(l.id))

          await commitDocument('enrolment', input.enrolmentId, {
            ...enrolment,
            completedLessonIdsJson: JSON.stringify(completedList),
            certificateIssued,
            published: true,
          })

          return {
            completedLessonIds: completedList,
            certificateIssued,
          }
        },
      }),
    ],
    blockTypes: [],
    auth,
  })
}
