# Storage Guide

The storage API reads and writes files the same way whether they live on the local filesystem, Amazon S3, or another cloud store. You name the stores (disks) once in config and pick one per call.

## Core Concepts

- **StorageManager** – Central registry for configuring and accessing multiple storage disks.
- **StorageDriver** – Interface for storage operations (put, get, delete, etc.). All drivers implement this interface.
- **Drivers** – Storage backends: Local (filesystem), S3 (AWS/compatible), and Memory (testing).

## Basic Usage

### Quick Start

```ts
import { StorageManager } from '@guren/core'

const storage = new StorageManager({
  default: 'local',
  disks: {
    local: {
      driver: 'local',
      root: './storage/app',
      url: '/storage',
    },
  },
})

// Store a file
await storage.disk().put('avatars/user-1.jpg', imageBuffer)

// Retrieve a file
const content = await storage.disk().get('avatars/user-1.jpg')

// Check if file exists
const exists = await storage.disk().exists('avatars/user-1.jpg')

// Delete a file
await storage.disk().delete('avatars/user-1.jpg')
```

In an app you do not build the manager yourself. `bunx guren add storage` writes `config/storage.ts`, which binds it as `storage` (see [Choosing a Disk per Environment](#choosing-a-disk-per-environment)); get it with `this.make('storage')` in a controller or `resolve<StorageManager>('storage')` elsewhere. The examples below call it `storage`.

### File Operations

```ts
const disk = storage.disk()

// Storing files
await disk.put('file.txt', 'Hello World')                    // String content
await disk.put('image.jpg', imageBuffer)                      // Buffer content
await disk.put('data.json', JSON.stringify(data), {          // With options
  contentType: 'application/json',
})
await disk.putFile('uploads/report.pdf', './temp/report.pdf') // From local file

// Retrieving files
const buffer = await disk.get('file.txt')                    // Get as Buffer
const text = await disk.getAsString('file.txt')              // Get as string

// File existence
const exists = await disk.exists('file.txt')

// Deleting files
await disk.delete('file.txt')                                // Single file
await disk.deleteMany(['file1.txt', 'file2.txt'])            // Multiple files

// Copying and moving
await disk.copy('original.txt', 'copy.txt')
await disk.move('old-path.txt', 'new-path.txt')
```

### File Metadata

```ts
const disk = storage.disk()

// Get file size (bytes)
const size = await disk.size('file.txt')

// Get last modified date
const lastModified = await disk.lastModified('file.txt')

// Get all metadata
const metadata = await disk.metadata('file.txt')
// { path, size, lastModified, contentType?, visibility?, metadata? }
```

### URLs

```ts
const disk = storage.disk()

// Get public URL
const url = disk.url('avatars/user-1.jpg')
// e.g., '/storage/avatars/user-1.jpg' (local)
// e.g., 'https://bucket.s3.region.amazonaws.com/avatars/user-1.jpg' (S3)

// Get temporary signed URL (S3 only)
const expiration = new Date(Date.now() + 3600 * 1000) // 1 hour
const signedUrl = await disk.temporaryUrl('private/report.pdf', expiration)
```

### Directories

```ts
const disk = storage.disk()

// List files in directory
const files = await disk.files('uploads')              // Direct children only
const allFiles = await disk.allFiles('uploads')        // Recursive

// List subdirectories
const dirs = await disk.directories('uploads')

// Create directory
await disk.makeDirectory('uploads/images')

// Delete directory (with contents)
await disk.deleteDirectory('uploads/temp')
```

### Visibility

Where visibility lives depends on the backend, and the driver tells you which one you have rather than pretending:

- **Per object**: S3 with ACLs enabled. `setVisibility()` changes one file.
- **Per disk**: a local disk (reachability comes from the disk root and whatever serves it), S3 with `acl: false`, and Cloudflare R2. The disk declares its `visibility`; asking for the other value is refused instead of silently doing nothing. On S3 and R2 that is an error today; the local driver warns and will error in the next major, since it has been accepting these calls for a while.

```ts
const disk = storage.disk('public')       // declared visibility: 'public'

await disk.put('file.txt', content)                  // inherits the disk's visibility
await disk.put('file.txt', content, { visibility: 'public' })  // same thing, stated explicitly
await disk.getVisibility('file.txt')                 // 'public' — throws if the file is not there

// On a per-object backend this moves one file:
await storage.disk('s3').setVisibility('file.txt', 'private')

// On a per-disk backend the request is refused rather than silently
// dropped. Put the file on a disk with the visibility you want instead:
await storage.disk('local').put('secret.pdf', content)
```

## Configuration

### Multiple Disks

`config/storage.ts` declares the disks the app stores to. Each disk reads its credentials from the validated `env`:

```ts
// config/storage.ts
import { defineStorageConfig } from '@guren/core'

export default defineStorageConfig((env) => ({
  default: 'local',
  disks: {
    local: {
      driver: 'local',
      root: './storage/app',
      visibility: 'private',
    },
    public: {
      driver: 'local',
      root: './public/storage',
      url: '/storage',
      visibility: 'public',
    },
    s3: {
      driver: 's3',
      bucket: env.AWS_BUCKET ?? '',
      region: env.AWS_REGION ?? 'us-east-1',
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      visibility: 'private',
    },
    memory: {
      driver: 'memory',
    },
  },
}))
```

```ts
// src/app.ts
import { createApp } from '@guren/core'
import env from '../config/env.js'
import storage from '../config/storage.js'

const app = createApp({ env, config: [storage] })
```

Every key the callback reads (`AWS_BUCKET`, `AWS_REGION`, ...) must be declared in `config/env.ts`; see the [configuration guide](./configuration.md). The definition binds the manager as `storage`, so code resolves it from the container:

```ts
const storage = app.container.make('storage')

// Use default disk (local)
await storage.disk().put('file.txt', 'content')

// Use specific disk
await storage.disk('s3').put('uploads/file.txt', content)
await storage.disk('public').put('images/logo.png', logoBuffer)
```

Apps that configure storage in a service provider keep working; see [Apps with service providers](./configuration.md#apps-with-service-providers).

### Driver Options

**Local Driver:**
| Option | Default | Description |
|--------|---------|-------------|
| `root` | required | Root directory for file storage. A relative path resolves from the directory the process starts in |
| `url` | `''` | Base URL for public file access |
| `visibility` | `'private'` | Default visibility for new files |

Start the app from its own root directory, or give `root` an absolute path. A server started from another directory writes uploads somewhere else than `attachments:prune` scans, and than `public/` is served from, because the public directory is found from the app's files and not from the working directory.

Local disks reject a path that leaves the disk through a symbolic link, including a dangling link whose target sits outside. Links that resolve inside the disk are followed as usual, and the configured root itself may be a link. Keep the root and its parent directories under trusted ownership: path checks do not protect against another process replacing directories during an operation.

**S3 Driver:**
| Option | Default | Description |
|--------|---------|-------------|
| `bucket` | required | S3 bucket name |
| `region` | `'us-east-1'` | AWS region |
| `endpoint` | - | Custom endpoint (for S3-compatible services) |
| `accessKeyId` | - | AWS access key ID |
| `secretAccessKey` | - | AWS secret access key |
| `prefix` | `''` | Key prefix for all files |
| `url` | auto | Base URL for public access |
| `visibility` | `'private'` | Default visibility for new files |

**Memory Driver:**
| Option | Default | Description |
|--------|---------|-------------|
| `url` | `''` | Base URL for file URLs |

## S3 Configuration

### AWS S3

```ts
// config/storage.ts
import { defineStorageConfig } from '@guren/core'

export default defineStorageConfig((env) => ({
  default: 's3',
  disks: {
    s3: {
      driver: 's3',
      bucket: 'my-bucket',
      region: 'ap-northeast-1',
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    },
  },
}))
```

### S3-Compatible Services

For services like MinIO, DigitalOcean Spaces, or Cloudflare R2, point the S3 driver at the service's endpoint. Each is one more entry under `disks`:

```ts
// config/storage.ts
import { defineStorageConfig } from '@guren/core'

export default defineStorageConfig((env) => ({
  default: 'minio',
  disks: {
    minio: {
      driver: 's3',
      bucket: 'my-bucket',
      region: 'us-east-1',
      endpoint: 'http://localhost:9000',
      accessKeyId: 'minioadmin',
      secretAccessKey: 'minioadmin',
    },
    spaces: {
      driver: 's3',
      bucket: 'my-space',
      region: 'nyc3',
      endpoint: 'https://nyc3.digitaloceanspaces.com',
      accessKeyId: env.DO_SPACES_KEY,
      secretAccessKey: env.DO_SPACES_SECRET,
      url: 'https://my-space.nyc3.cdn.digitaloceanspaces.com',
    },
    r2: {
      driver: 's3',
      bucket: 'my-bucket',
      region: 'auto',
      endpoint: `https://${env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
  },
}))
```

Declare the keys these disks read (`DO_SPACES_KEY`, `CF_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, ...) in `config/env.ts`. Make an endpoint key such as `CF_ACCOUNT_ID` required for the disk the app selects: declared `.optional()` and left unset, it turns the endpoint into `https://undefined.r2.cloudflarestorage.com`.

Endpoints that do not implement S3 object ACLs (R2 documents `x-amz-acl` and the ACL operations as unsupported, and MinIO deployments vary) need `acl: false`. The driver then stops sending the header, `getVisibility()` reports the disk's configured `visibility`, and `put({ visibility })` / `setVisibility()` throw when asked for the other value instead of silently not applying it:

```ts
// config/storage.ts
import { defineStorageConfig } from '@guren/core'

export default defineStorageConfig((env) => ({
  default: 'r2',
  disks: {
    r2: {
      driver: 's3',
      bucket: 'my-bucket',
      region: 'auto',
      endpoint: `https://${env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      acl: false,
      visibility: 'public',
    },
  },
}))
```

> [!NOTE]
> On Cloudflare Workers, use the bucket binding instead of the S3 API: `R2Driver` from `@guren/plugin-cloudflare` needs no credentials and no AWS SDK. The S3 recipe above is for reaching R2 from other runtimes (a Bun server, a script, Lambda). See the [Cloudflare Workers guide](./cloudflare.md#storage-r2).

### Pre-signed URLs

Generate temporary URLs for private files:

```ts
const disk = storage.disk('s3')

// URL valid for 1 hour
const expiration = new Date(Date.now() + 3600 * 1000)
const url = await disk.temporaryUrl('private/document.pdf', expiration)
```

### Choosing a Disk per Environment

Declare every disk once and pick one with an environment variable, the way `bunx guren add storage` scaffolds it. Drivers are built on first use, so a disk you never touch never constructs a client or opens a connection:

```ts
// config/storage.ts
import { defineStorageConfig, type DiskConfig } from '@guren/core'

export default defineStorageConfig((env) => {
  const disks: Record<string, DiskConfig> = {
    // Not served by anything. Uploads belong here; see the note below.
    local: { driver: 'local', root: './storage/app' },
    // Served, because it is inside public/. For assets you ship.
    public: { driver: 'local', root: './public/storage', url: '/storage', visibility: 'public' },
  }

  if (env.S3_BUCKET) {
    disks.s3 = { driver: 's3', bucket: env.S3_BUCKET, region: 'ap-northeast-1' }
  }

  if (!Object.hasOwn(disks, env.STORAGE_DISK)) {
    throw new Error(
      `STORAGE_DISK="${env.STORAGE_DISK}" is not a declared disk. Declare it in config/storage.ts or use one of: ${Object.keys(disks).join(', ')}.`,
    )
  }

  return { default: env.STORAGE_DISK, disks }
})
```

`STORAGE_DISK=local` in development, `STORAGE_DISK=s3` in production: no code change, and `storage.disk()` returns whichever one is selected. `guren add storage` declares `STORAGE_DISK`; declare `S3_BUCKET` yourself in `config/env.ts`.

`guren add storage` also adds `storage/app/` and `public/storage` to `.gitignore`. Both hold files the app writes while it runs (the `local` disk's uploads, the `public` disk, and the link `guren storage:link` creates), so `git add -A` would otherwise commit what users uploaded. Running the command again adds nothing twice. A file you commit with the app, such as a logo, goes elsewhere under `public/`.

> [!WARNING]
> **Do not root a disk that receives uploads inside `public/`, or anywhere `guren storage:link` exposes.** Everything under the served tree is fetchable by URL with no signature, no expiry and no authorization check, including files a stranger uploaded. Keep uploads on a disk like `local` above and hand them out through the [attachments delivery route](./attachments.md); `guren check` fails an attachments config whose disk is reachable that way.

Two things to know about this shape:

- **The config values are read at boot**, even for a disk you never resolve: the callback runs when the app boots, after `config/env.ts` is validated. So declare a variable that only one environment's disk needs as `.optional()`. A required declaration fails the boot wherever the variable is unset, whether or not that environment ever touches the disk. Guarding the disk on the variable, as `S3_BUCKET` is above, keeps the disk out of the map where it is not configured.
- **An unknown name is not caught by the manager.** It accepts `default: 'typo'` and only throws `Storage disk not found: typo` when a disk is first resolved, which can be inside a queued job. The scaffolded `config/storage.ts` checks `STORAGE_DISK` against its own disk map when the app boots for this reason, and so does the definition above. With `S3_BUCKET` unset, `STORAGE_DISK=s3` fails the boot instead of the first upload.

## File Uploads

> [!NOTE]
> For uploads that belong to a model (a post's cover image, a user's
> avatar), the [attachments layer](./attachments.md) handles naming,
> storage, image validation, thumbnail variants, and cleanup in one call
> (`Post.attach(post.id, 'cover', file)`). The recipes below are the
> lower-level, path-oriented storage API.

### Handling Form Uploads

```ts
import { Controller } from '@guren/core'

export class UploadController extends Controller {
  async store() {
    const formData = await this.request.formData()
    const file = formData.get('avatar') as File

    if (!file) {
      return this.json({ error: 'No file uploaded' }, 400)
    }

    // Validate file
    if (!file.type.startsWith('image/')) {
      return this.json({ error: 'Invalid file type' }, 400)
    }

    if (file.size > 5 * 1024 * 1024) { // 5MB
      return this.json({ error: 'File too large' }, 400)
    }

    // Store the file
    const buffer = Buffer.from(await file.arrayBuffer())
    const ext = file.name.split('.').pop()
    const filename = `avatars/${crypto.randomUUID()}.${ext}`

    // Uploads stay on the private `local` disk, never under public/.
    // Serve them through a route that checks access.
    await storage.disk('local').put(filename, buffer, {
      contentType: file.type,
    })

    return this.json({ path: filename })
  }
}
```

### Streaming Large Files

For large files, consider streaming:

```ts
import { Controller } from '@guren/core'

export class DownloadController extends Controller {
  async show() {
    const path = this.request.param('path')
    const content = await storage.disk().get(path)

    if (!content) {
      return this.notFound()
    }

    const metadata = await storage.disk().metadata(path)

    return new Response(content, {
      headers: {
        'Content-Type': metadata?.contentType ?? 'application/octet-stream',
        'Content-Length': String(content.length),
        'Content-Disposition': `attachment; filename="${path.split('/').pop()}"`,
      },
    })
  }
}
```

## Testing

Use the Memory driver for testing:

```ts
import { describe, test, expect, beforeEach } from 'bun:test'
import { StorageManager, MemoryDriver } from '@guren/core'

describe('File uploads', () => {
  let storage: StorageManager

  beforeEach(() => {
    storage = new StorageManager({
      default: 'memory',
      disks: {
        memory: { driver: 'memory' },
      },
    })
  })

  test('stores uploaded file', async () => {
    const content = Buffer.from('test content')
    await storage.disk().put('test.txt', content)

    expect(await storage.disk().exists('test.txt')).toBe(true)
    expect(await storage.disk().getAsString('test.txt')).toBe('test content')
  })

  test('deletes file', async () => {
    await storage.disk().put('test.txt', 'content')
    await storage.disk().delete('test.txt')

    expect(await storage.disk().exists('test.txt')).toBe(false)
  })

  test('lists files in directory', async () => {
    await storage.disk().put('uploads/file1.txt', 'content1')
    await storage.disk().put('uploads/file2.txt', 'content2')

    const files = await storage.disk().files('uploads')
    expect(files).toHaveLength(2)
  })
})
```

## Best Practices

1. **Use environment variables**: Never hardcode credentials or bucket names. Declare them in `config/env.ts` and read them in `config/storage.ts`.

2. **Validate uploads**: Always validate file types, sizes, and content before storing.

3. **Generate unique filenames**: Avoid collisions by using UUIDs or timestamps.

4. **Use appropriate visibility**: Default to private; only make files public when necessary.

5. **Use pre-signed URLs**: For private files, generate temporary URLs instead of making them public. For model attachments, the [signed delivery route](./attachments.md#urls-and-visibility) covers this on every driver, local disks and binding-only R2 included.

6. **Organize with directories**: Use meaningful directory structures (`avatars/`, `documents/`, etc.).

7. **Use Memory driver for testing**: Avoid filesystem or network calls in tests.

8. **Handle errors gracefully**: Check for null returns from `get()` and `metadata()`.
