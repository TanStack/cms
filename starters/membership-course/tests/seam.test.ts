import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { closeStore, commitDocument } from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { registerMembershipCourseCms } from '../src/cms.config'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-membership-course — Class #14 (Seam S4 & S6 progress state machine)', () => {
  it('enforces member != staff auth (S4), drip unlock schedule, ordered lesson prerequisites, quiz validation, and certificate issuance', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-membership-course-'))
    dirs.push(dataDir)
    registerMembershipCourseCms({ dataDir })
    const handler = createCmsApiHandler()

    // Seed 2 lessons: Lesson 1 (day 0), Lesson 2 (day 7 with quiz)
    await commitDocument('lesson', 'lesson-1', {
      title: '1. Foundations of Schema-as-Code',
      order: 1,
      dripDayOffset: 0,
      body: 'Welcome to Lesson 1.',
      published: true,
    })
    await commitDocument('lesson', 'lesson-2', {
      title: '2. Governance & Review Queues',
      order: 2,
      dripDayOffset: 7,
      quizAnswer: 'S3',
      body: 'Welcome to Lesson 2.',
      published: true,
    })

    // Seed student enrolment at day 2
    await commitDocument('enrolment', 'enrol-student-1', {
      memberEmail: 'student@example.com',
      daysSinceEnrolment: 2,
      completedLessonIdsJson: '[]',
      certificateIssued: false,
      published: true,
    })

    // S4: Enrolled student token fails closed against the canned admin API
    const studentAdminAttempt = await handler(
      new Request('http://localhost/api/cms/v1/ops/listDocumentSummaries', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-actor': 'member:student@example.com',
        },
        body: JSON.stringify({ collection: 'lesson', status: 'all' }),
      }),
    )
    expect(studentAdminAttempt.status).toBe(401)

    // Drip lock: attempting Lesson 2 on day 2 is rejected
    await expect(
      invokeAnyOp(
        'completeLessonAndQuiz',
        {
          enrolmentId: 'enrol-student-1',
          lessonId: 'lesson-2',
          submittedQuizAnswer: 'S3',
        },
        { request: new Request('http://localhost') },
      ),
    ).rejects.toThrow(/drip-locked/)

    // Advance student to day 8, but try Lesson 2 before completing Lesson 1 -> prerequisite rejected
    await commitDocument('enrolment', 'enrol-student-1', {
      memberEmail: 'student@example.com',
      daysSinceEnrolment: 8,
      completedLessonIdsJson: '[]',
      certificateIssued: false,
      published: true,
    })
    await expect(
      invokeAnyOp(
        'completeLessonAndQuiz',
        {
          enrolmentId: 'enrol-student-1',
          lessonId: 'lesson-2',
          submittedQuizAnswer: 'S3',
        },
        { request: new Request('http://localhost') },
      ),
    ).rejects.toThrow(/Prerequisite lesson/)

    // Complete Lesson 1
    const step1 = (await invokeAnyOp(
      'completeLessonAndQuiz',
      { enrolmentId: 'enrol-student-1', lessonId: 'lesson-1' },
      { request: new Request('http://localhost') },
    )) as { completedLessonIds: Array<string>; certificateIssued: boolean }
    expect(step1.completedLessonIds).toEqual(['lesson-1'])
    expect(step1.certificateIssued).toBe(false)

    // Wrong quiz answer on Lesson 2 is rejected
    await expect(
      invokeAnyOp(
        'completeLessonAndQuiz',
        {
          enrolmentId: 'enrol-student-1',
          lessonId: 'lesson-2',
          submittedQuizAnswer: 'wrong',
        },
        { request: new Request('http://localhost') },
      ),
    ).rejects.toThrow(/Incorrect quiz answer/)

    // Correct quiz answer completes Lesson 2 and issues the certificate
    const step2 = (await invokeAnyOp(
      'completeLessonAndQuiz',
      {
        enrolmentId: 'enrol-student-1',
        lessonId: 'lesson-2',
        submittedQuizAnswer: 'S3',
      },
      { request: new Request('http://localhost') },
    )) as { completedLessonIds: Array<string>; certificateIssued: boolean }
    expect(step2.completedLessonIds).toEqual(['lesson-1', 'lesson-2'])
    expect(step2.certificateIssued).toBe(true)
  })
})
