import photos from '../src/data/photos.json' with { type: 'json' };
import { galleryHandler } from './photos.js';

export default { fetch: galleryHandler(photos) };
