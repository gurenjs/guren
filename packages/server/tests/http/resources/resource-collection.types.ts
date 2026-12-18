import { collect, Resource } from '../../../src/http/resources/Resource'

/**
 * A type-only fixture: `bun run typecheck` is the assertion. A collection is typed by the
 * resource's `TData`, so it assigns to a page prop of that type with no `.map()` by hand.
 */
interface PostRow {
  id: number
  title: string
}

type PostData = {
  id: number
  title: string
}

class PostResource extends Resource<PostRow, PostData> {
  toArray(): PostData {
    return { id: this.resource.id, title: this.resource.title }
  }
}

class LooseResource extends Resource<PostRow> {
  toArray() {
    return { id: this.resource.id }
  }
}

const rows: PostRow[] = [{ id: 1, title: 'a' }]

export const fromStatic: PostData[] = PostResource.collection(rows)
export const fromCollect: PostData[] = collect(rows, PostResource)
export const firstTitle: string = PostResource.collection(rows)[0]!.title

// @ts-expect-error a resource with no TData still yields ResourceData, which is not a PostData
export const loose: PostData[] = LooseResource.collection(rows)
