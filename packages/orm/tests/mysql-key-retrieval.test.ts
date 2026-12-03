import { describe, expect, it } from 'bun:test'
import { driverAcceptsKeyRetrievalOption, publicKeyRetrievalDefault } from '../src/mysql-key-retrieval'
import { describeServerDatabase } from '../src/database-description'

describe('publicKeyRetrievalDefault', () => {
  it.each([
    'mysql://guren:guren@127.0.0.1:33306/guren',
    'mysql://root:guren@localhost:33306/guren_smoke',
    'mysql://guren:guren@[::1]:3306/guren',
  ])('opts in for the loopback address in %s', (url) => {
    expect(publicKeyRetrievalDefault(url, undefined, true)).toEqual({ allowPublicKeyRetrieval: true })
  })

  it('leaves a remote host to fetch no key over plain TCP', () => {
    expect(publicKeyRetrievalDefault('mysql://app:secret@db.example.com:3306/app', undefined, true)).toEqual({})
  })

  it('leaves the choice to a connection string that states it', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren?allowPublicKeyRetrieval=false', undefined, true)).toEqual({})
  })

  it('leaves the choice to client options that state it', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', { allowPublicKeyRetrieval: false }, true)).toEqual({})
  })

  it('does not opt in when a client option may move the endpoint off the loopback host', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', { host: 'db.example.com' }, true)).toEqual({})
  })

  it('does not opt in when an empty client option key sits before a host override', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', { '': 1, host: 'db.example.com' }, true)).toEqual({})
  })

  it('passes nothing to a driver that does not know the option', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', undefined, false)).toEqual({})
  })

  it('reads no endpoint from a string that is not a URL', () => {
    expect(publicKeyRetrievalDefault('not a url', undefined, true)).toEqual({})
  })
})

describe('driverAcceptsKeyRetrievalOption', () => {
  it('reads the option off the ConnectionConfig of mysql2 3.26 and later', () => {
    class ConnectionConfig {
      allowPublicKeyRetrieval = false
    }
    expect(driverAcceptsKeyRetrievalOption({ ConnectionConfig })).toBe(true)
  })

  it('reads an older ConnectionConfig, which has no such field, as not knowing it', () => {
    class ConnectionConfig {
      host = 'localhost'
    }
    expect(driverAcceptsKeyRetrievalOption({ ConnectionConfig })).toBe(false)
  })

  it('takes a module with no ConnectionConfig, such as a deploy build stub, as current', () => {
    expect(driverAcceptsKeyRetrievalOption({ createPool: () => undefined })).toBe(true)
  })

  it('reads the mysql2 this repository installs', async () => {
    expect(driverAcceptsKeyRetrievalOption(await import('mysql2'))).toBe(true)
  })
})

describe('describeServerDatabase with the key retrieval options', () => {
  it('still reads a loopback database as local when the URL opts in itself', () => {
    expect(describeServerDatabase('mysql', 'mysql://guren:guren@127.0.0.1:33306/guren?allowPublicKeyRetrieval=true', undefined).location).toBe('local')
  })

  it('still reads a loopback database as local when the client options pin a key', () => {
    expect(describeServerDatabase('mysql', 'mysql://guren:guren@127.0.0.1:33306/guren', { serverPublicKey: 'key' }).location).toBe('local')
  })
})
