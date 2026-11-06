import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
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
})
