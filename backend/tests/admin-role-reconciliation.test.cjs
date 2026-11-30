const assert = require('node:assert/strict')
const test = require('node:test')

const { db } = require('../src/database.ts')
const { AdminRoleError, changePlatformRole } = require('../src/admin-role-service.ts')

const actorId = 'c0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab'
const targetId = 'd0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab'
const applicationId = 'e0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab'
const roleRecordId = 'f0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab'

function installClient(query) {
  const client = {
    query,
    release() {},
  }
  const originalDescriptor = Object.getOwnPropertyDescriptor(db, 'connect')

  Object.defineProperty(db, 'connect', {
    configurable: true,
    value: async () => client,
  })

  return () => {
    if (originalDescriptor) {
      Object.defineProperty(db, 'connect', originalDescriptor)
    } else {
      Reflect.deleteProperty(db, 'connect')
    }
  }
}

function responseFor(text, rowCount = 0, rows = []) {
  return { command: '', fields: [], oid: 0, rowCount, rows }
}

function createRoleGrantClient({ pendingApplication = true, failApplicationUpdate = false } = {}) {
  const statements = []
  const client = {
    async query(text, values) {
      statements.push({ text, values })

      if (text.startsWith('SELECT pr.role')) {
        return responseFor(text, 1, [{ role: 'super_admin' }])
      }
      if (text.startsWith('SELECT id, status, email_verified_at')) {
        return responseFor(text, 1, [{
          id: targetId,
          status: 'active',
          email_verified_at: new Date(),
        }])
      }
      if (text.startsWith('SELECT role')) {
        return responseFor(text, 0)
      }
      if (text.startsWith('INSERT INTO public.platform_roles')) {
        return responseFor(text, 1, [{ id: roleRecordId }])
      }
      if (text.startsWith('SELECT id') && text.includes('moderator_applications')) {
        return responseFor(text, pendingApplication ? 1 : 0, pendingApplication ? [{ id: applicationId }] : [])
      }
      if (text.startsWith('UPDATE public.moderator_applications')) {
        return responseFor(text, failApplicationUpdate ? 0 : 1, failApplicationUpdate ? [] : [{ id: applicationId }])
      }
      return responseFor(text)
    },
    statements,
  }

  return client
}

test('moderator role assignment approves and audits a pending application in the transaction', async () => {
  const client = createRoleGrantClient()
  const restore = installClient(client.query.bind(client))

  try {
    const result = await changePlatformRole(
      actorId,
      targetId,
      'approved_moderator',
      'approve'
    )

    assert.deepEqual(result, {
      action: 'approve',
      role: 'approved_moderator',
      userId: targetId,
      changed: true,
      applicationResolved: true,
    })

    const applicationUpdate = client.statements.find(
      statement => statement.text.startsWith('UPDATE public.moderator_applications')
    )
    assert.ok(applicationUpdate)
    assert.match(applicationUpdate.text, /reviewed_by = \$2/)
    assert.match(applicationUpdate.text, /reviewed_at = NOW\(\)/)
    assert.match(applicationUpdate.text, /decision_note = \$3/)
    assert.deepEqual(applicationUpdate.values, [
      applicationId,
      actorId,
      'Approved via direct moderator role assignment.',
    ])

    const auditStatements = client.statements.filter(
      statement => statement.text.startsWith('INSERT INTO public.audit_events')
    )
    assert.deepEqual(auditStatements.map(statement => statement.values[1]), [
      'admin.role.approved',
      'admin.moderator.approved',
    ])
    assert.equal(auditStatements[1].values[2], 'moderator_application')
    assert.equal(auditStatements[1].values[3], applicationId)
    assert.equal(
      JSON.parse(auditStatements[1].values[4]).decisionSource,
      'direct_role_assignment'
    )
    assert.equal(client.statements.at(-1).text, 'COMMIT')
  } finally {
    restore()
  }
})

test('role no-op does not resolve a pending application', async () => {
  const client = createRoleGrantClient()
  const statements = client.statements
  const originalQuery = client.query
  client.query = async (text, values) => {
    if (text.startsWith('INSERT INTO public.platform_roles')) {
      statements.push({ text, values })
      return responseFor(text, 0)
    }
    return originalQuery.call(client, text, values)
  }
  const restore = installClient(client.query.bind(client))

  try {
    const result = await changePlatformRole(
      actorId,
      targetId,
      'approved_moderator',
      'approve'
    )

    assert.equal(result.changed, false)
    assert.equal(result.applicationResolved, false)
    assert.equal(
      statements.some(statement =>
        statement.text.includes('moderator_applications')
      ),
      false
    )
    assert.equal(
      statements.some(statement =>
        statement.text.startsWith('INSERT INTO public.audit_events')
      ),
      false
    )
  } finally {
    restore()
  }
})

test('role revocation does not resolve a pending application', async () => {
  const client = createRoleGrantClient()
  const originalQuery = client.query
  client.query = async (text, values) => {
    if (text.startsWith('UPDATE public.platform_roles')) {
      client.statements.push({ text, values })
      return responseFor(text, 1, [{ id: roleRecordId }])
    }
    return originalQuery.call(client, text, values)
  }
  const restore = installClient(client.query.bind(client))

  try {
    const result = await changePlatformRole(
      actorId,
      targetId,
      'approved_moderator',
      'revoke'
    )

    assert.equal(result.changed, true)
    assert.equal(result.applicationResolved, false)
    assert.equal(
      client.statements.some(statement =>
        statement.text.includes('moderator_applications')
      ),
      false
    )
  } finally {
    restore()
  }
})

test('failed application update rolls back the role grant and audit writes', async () => {
  const client = createRoleGrantClient({ failApplicationUpdate: true })
  const restore = installClient(client.query.bind(client))

  try {
    await assert.rejects(
      changePlatformRole(actorId, targetId, 'approved_moderator', 'approve'),
      error => error instanceof AdminRoleError && error.statusCode === 409
    )
    assert.equal(client.statements.at(-1).text, 'ROLLBACK')
    assert.equal(
      client.statements.some(statement => statement.text === 'COMMIT'),
      false
    )
  } finally {
    restore()
  }
})

test('self-directed role assignment is rejected before connecting to the database', async () => {
  let connectCalled = false
  const restore = installClient(async () => {
    connectCalled = true
    return responseFor('')
  })

  try {
    await assert.rejects(
      changePlatformRole(actorId, actorId, 'approved_moderator', 'approve'),
      error => error instanceof AdminRoleError && error.statusCode === 403
    )
    assert.equal(connectCalled, false)
  } finally {
    restore()
  }
})
