import { useState, type FormEvent } from 'react'
import { Head } from '@inertiajs/react'
import type { PaginatedPageProps } from '@guren/core'
import type { PostResourceData } from '@/app/Http/Resources/PostResource'
import { route } from '@/.guren/routes.gen'
import { createApiClient, type ApiRoutes } from '@/.guren/api-client.gen'
import { Button } from '@/resources/js/components/ui/Button'
import { Input } from '@/resources/js/components/ui/Input'
import { LinkCard } from '@/resources/js/components/ui/LinkCard'
import { Pagination } from '@/resources/js/components/ui/Pagination'
import Layout from '../../components/Layout.js'

interface Props extends PaginatedPageProps<PostResourceData> {}

// posts.search is an HTTP QUERY route (RFC 10008): safe like GET, but the
// criteria travel in a JSON body — HTML forms and Inertia navigation cannot
// send it, so the page calls it through the generated typed client.

// The client types the request body from the schema bound to the route, and
// json() from the `resource` hint the route declares — both come from the
// route definition, so this file never restates the wire shape.
const api = createApiClient<ApiRoutes>({ baseUrl: '' })

export default function PostsIndex({ data, pagination }: Props) {
  const [keywords, setKeywords] = useState('')
  const [results, setResults] = useState<PostResourceData[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function search(event: FormEvent) {
    event.preventDefault()
    const terms = keywords.split(/\s+/).filter((term) => term.length > 0)
    if (terms.length === 0) {
      setResults(null)
      setError(null)
      return
    }

    setSearching(true)
    setError(null)
    try {
      const response = await api.request('posts.search', { body: { keywords: terms } })
      if (!response.ok) {
        setError('Search failed — try fewer or shorter keywords.')
        return
      }
      const payload = await response.json()
      setResults(payload.data)
    } catch {
      setError('Search failed — check your connection and try again.')
    } finally {
      setSearching(false)
    }
  }

  const posts = results ?? data

  return (
    <Layout>
      <Head title="Posts" />
      <section className="space-y-6">
        <h1 className="flex items-center gap-3 text-3xl font-bold text-g-heading">
          <span aria-hidden className="h-7 w-[3px] shrink-0 rounded-full bg-[image:var(--g-tick)]" />
          Posts
        </h1>

        <form className="flex gap-2" onSubmit={search}>
          <Input
            type="search"
            value={keywords}
            onChange={(event) => setKeywords(event.target.value)}
            placeholder="Search posts…"
          />
          <Button type="submit" variant="secondary" disabled={searching}>Search</Button>
        </form>

        {error !== null && <p className="text-sm text-g-danger">{error}</p>}

        {results !== null && (
          <p className="text-sm text-g-text-2">
            {results.length} {results.length === 1 ? 'result' : 'results'} ·{' '}
            <button
              type="button"
              onClick={() => {
                setKeywords('')
                setResults(null)
                setError(null)
              }}
              className="text-g-accent-text transition hover:underline"
            >
              Clear
            </button>
          </p>
        )}

        <div className="space-y-4">
          {posts.map((post) => (
            <LinkCard
              key={post.id}
              href={route('posts.show', { id: post.id })}
              title={post.title}
              meta={post.author ? `by ${post.author.name}` : undefined}
            >
              {post.excerpt}
            </LinkCard>
          ))}
        </div>

        {results === null && pagination?.links?.pages && (
          <Pagination links={pagination.links} />
        )}
      </section>
    </Layout>
  )
}
