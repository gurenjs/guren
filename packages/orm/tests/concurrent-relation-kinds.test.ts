import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { Model } from '../src/Model'
import { outcomeOf } from './concurrent-reads-fixture'
import { articles, clips, countries, openRelationsSqlite, people, pictures, profiles } from './concurrent-relations-fixture'
import type { RelationReadControl } from './concurrent-relations-fixture'

describe('sibling loads of every relation kind, and the adapters they ask', () => {
  let fixture: ReturnType<typeof openRelationsSqlite>
  let control: RelationReadControl
  let plain: RelationReadControl
  let Country: typeof Model
  let Person: typeof Model
  let ArticleModel: typeof Model
  let Picture: typeof Model
  let savedMorphMap: Record<string, typeof Model> | undefined

  beforeEach(() => {
    fixture = openRelationsSqlite()
    control = fixture.control
    plain = fixture.plain
    const { Base } = fixture
    // morphMany stores the owner's class name as the type, so these two carry the names the rows hold.
    class Article extends Base { static override table = articles }
    class Clip extends Base { static override table = clips }
    class Profile extends Base { static override table = profiles }
    Country = class extends Base { static override table = countries }
    Person = class extends Base { static override table = people }
    Picture = class extends Base { static override table = pictures }
    ArticleModel = Article

    Country.hasMany('people', Person, 'countryId', 'id')
    Country.hasManyThrough('articles', Article, Person, 'countryId', 'personId')
    Person.hasOne('profile', Profile, 'personId', 'id')
    Person.hasMany('articles', Article, 'personId', 'id')
    Person.belongsTo('country', Country, 'countryId', 'id')
    Article.belongsTo('person', Person, 'personId', 'id')
    Article.morphMany('pictures', Picture, 'imageable')
    Clip.morphMany('pictures', Picture, 'imageable')
    Picture.morphTo('imageable', 'imageable')
    Picture.morphTo('subject', 'imageable')
    // Writes the key the morphTo siblings read, so a level holding both stays serial.
    Picture.belongsTo('imageableType', Clip, 'imageableId', 'id')

    savedMorphMap = Model.morphMap
    Model.morphMap = { Article, Clip }
  })

  afterEach(async () => {
    Model.morphMap = savedMorphMap
    await fixture.drain()
    fixture.close()
  })

  async function oneAtATimeAndTogether(run: () => Promise<unknown>) {
    control.concurrent = false
    const serial = await outcomeOf(run)
    const serialMax = Math.max(control.maxInFlight, plain.maxInFlight)
    await fixture.drain()
    control.concurrent = true
    const together = await outcomeOf(run)
    const result = { serial, together, serialMax, togetherMax: control.maxInFlight, plainMax: plain.maxInFlight }
    await fixture.drain()
    return result
  }

  it('overlaps hasOne, hasManyThrough, morphMany and morphTo siblings with the serial outcome', async () => {
    control.delayMs = () => 2
    const runs: Array<() => Promise<unknown>> = [
      () => Person.with(['profile', 'articles', 'country']),
      () => Country.with(['articles', 'people']),
      () => ArticleModel.with(['pictures', 'person']),
      () => Picture.with(['imageable', 'subject']),
      () => Person.withCount(['profile', 'articles']),
    ]
    for (const run of runs) {
      const { serial, together, serialMax, togetherMax } = await oneAtATimeAndTogether(run)
      expect(serial.startsWith('value')).toBe(true)
      expect(together).toBe(serial)
      expect(serialMax).toBe(1)
      expect(togetherMax).toBeGreaterThan(1)
    }
  })

  it('stays serial when a sibling writes the type or id column a morphTo reads', async () => {
    control.delayMs = () => 2
    const { serial, together, togetherMax } = await oneAtATimeAndTogether(() => Picture.with(['imageable', 'imageableType'] as never))
    expect(serial.startsWith('value')).toBe(true)
    expect(together).toBe(serial)
    expect(togetherMax).toBe(1)
  })

  describe('with related models on an adapter that has no CONCURRENT_READS', () => {
    let Author: typeof Model

    beforeEach(() => {
      const { Base, PlainBase } = fixture
      class PlainProfile extends PlainBase { static override table = profiles }
      class PlainArticle extends PlainBase { static override table = articles }
      class PlainPicture extends PlainBase { static override table = pictures }
      class NestedArticle extends Base { static override table = articles }
      class OtherNestedArticle extends Base { static override table = articles }
      class AuthorModel extends Base { static override table = people }
      NestedArticle.morphMany('pictures', PlainPicture, 'imageable')
      OtherNestedArticle.morphMany('pictures', PlainPicture, 'imageable')
      AuthorModel.hasOne('profile', PlainProfile, 'personId', 'id')
      AuthorModel.hasMany('articles', PlainArticle, 'personId', 'id')
      AuthorModel.hasMany('nested', NestedArticle, 'personId', 'id')
      AuthorModel.hasMany('otherNested', OtherNestedArticle, 'personId', 'id')
      AuthorModel.belongsTo('country', Country, 'countryId', 'id')
      Author = AuthorModel
    })

    const runs: Array<[string, () => Promise<unknown>]> = [
      ['with()', () => Author.with(['profile', 'articles'])],
      ['withCount()', () => Author.withCount(['profile', 'articles'])],
      ['with() reaching it through nested paths', () => Author.with(['nested.pictures', 'otherNested.pictures'])],
    ]

    for (const [label, run] of runs) {
      it(`sends that adapter one read at a time for ${label}`, async () => {
        control.delayMs = () => 2
        plain.delayMs = () => 2
        const { serial, together, plainMax } = await oneAtATimeAndTogether(run)
        expect(serial.startsWith('value')).toBe(true)
        expect(together).toBe(serial)
        expect(plainMax).toBe(1)
      })
    }

    it('still overlaps when every related adapter allows it', async () => {
      control.delayMs = () => 2
      const { together, serial, togetherMax } = await oneAtATimeAndTogether(() => Author.with(['country', 'nested']))
      expect(together).toBe(serial)
      expect(togetherMax).toBeGreaterThan(1)
    })
  })

  describe('Model[Symbol.for("guren.orm.concurrentLookups")]', () => {
    const lookups = (model: typeof Model): unknown =>
      (model as unknown as Record<symbol, () => unknown>)[Symbol.for('guren.orm.concurrentLookups')].call(model)

    it('is true outside a transaction, false inside one, and true again after it', async () => {
      expect(lookups(Person)).toBe(true)
      let inside: unknown
      await Person.transaction(async () => {
        inside = lookups(Person)
      })
      expect(inside).toBe(false)
      expect(lookups(Person)).toBe(true)
    })

    it('is false on a model overriding find or findOrFail', () => {
      class OwnFind extends Person {}
      Object.defineProperty(OwnFind, 'find', { value: async () => null })
      class OwnFindOrFail extends Person {}
      Object.defineProperty(OwnFindOrFail, 'findOrFail', { value: async () => ({}) })
      expect(lookups(OwnFind)).toBe(false)
      expect(lookups(OwnFindOrFail)).toBe(false)
    })

    it('is false on a model whose adapter has no probe', () => {
      class PlainPerson extends fixture.PlainBase { static override table = people }
      expect(lookups(PlainPerson)).toBe(false)
    })
  })
})
