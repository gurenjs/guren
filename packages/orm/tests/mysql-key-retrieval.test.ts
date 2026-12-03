import { describe, expect, it } from 'bun:test'
import { publicKeyRetrievalDefault } from '../src/mysql-key-retrieval'
import { describeServerDatabase } from '../src/database-description'

const CURRENT = '3.26.1'

describe('publicKeyRetrievalDefault', () => {
  it.each([
    'mysql://guren:guren@127.0.0.1:33306/guren',
    'mysql://root:guren@localhost:33306/guren_smoke',
    'mysql://guren:guren@[::1]:3306/guren',
  ])('opts in for the loopback address in %s', (url) => {
    expect(publicKeyRetrievalDefault(url, undefined, CURRENT)).toEqual({ allowPublicKeyRetrieval: true })
  })

  it('leaves a remote host to fetch no key over plain TCP', () => {
    expect(publicKeyRetrievalDefault('mysql://app:secret@db.example.com:3306/app', undefined, CURRENT)).toEqual({})
  })

  it('leaves the choice to a connection string that states it', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren?allowPublicKeyRetrieval=false', undefined, CURRENT)).toEqual({})
  })

  it('leaves the choice to client options that state it', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', { allowPublicKeyRetrieval: false }, CURRENT)).toEqual({})
  })

  it('does not opt in when a client option may move the endpoint off the loopback host', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', { host: 'db.example.com' }, CURRENT)).toEqual({})
  })

  it('passes nothing to a mysql2 older than 3.26, which does not know the option', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', undefined, '3.23.2')).toEqual({})
  })

  it('opts in when the installed mysql2 version cannot be read', () => {
    expect(publicKeyRetrievalDefault('mysql://guren:guren@127.0.0.1:33306/guren', undefined, undefined)).toEqual({ allowPublicKeyRetrieval: true })
  })

  it('reads no endpoint from a string that is not a URL', () => {
    expect(publicKeyRetrievalDefault('not a url', undefined, CURRENT)).toEqual({})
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
