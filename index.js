'use strict';
const path = require('path');
const fs = require('graceful-fs');
const decompressTar = require('decompress-tar');
const decompressTarbz2 = require('decompress-tarbz2');
const decompressTargz = require('decompress-targz');
const decompressUnzip = require('decompress-unzip');
const makeDir = require('make-dir');
const pify = require('pify');
const stripDirs = require('strip-dirs');

const fsP = pify(fs);

const runPlugins = (input, opts) => {
	if (opts.plugins.length === 0) {
		return Promise.resolve([]);
	}

	return Promise.all(opts.plugins.map(x => x(input, opts))).then(files => files.reduce((a, b) => a.concat(b)));
};

const isInside = (target, root) => {
	const relative = path.relative(root, target);

	return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

const safeMakeDir = (dir, realOutputPath) => {
	return fsP.realpath(dir)
		.catch(_ => {
			const parent = path.dirname(dir);
			return safeMakeDir(parent, realOutputPath);
		})
		.then(realParentPath => {
			if (!isInside(realParentPath, realOutputPath)) {
				throw (new Error('Refusing to create a directory outside the output path.'));
			}

			return makeDir(dir).then(fsP.realpath);
		});
};

const preventWritingThroughSymlink = (destination, realOutputPath) => {
	return fsP.readlink(destination)
		.catch(_ => {
			// Either no file exists, or it's not a symlink. In either case, this is
			// not an escape we need to worry about in this phase.
			return null;
		})
		.then(symlinkPointsTo => {
			if (symlinkPointsTo) {
				throw new Error('Refusing to write into a symlink');
			}

			// No symlink exists at `destination`, so we can continue
			return realOutputPath;
		});
};

// Resolves a link target the way the file system would. This goes through the path
// one segment at a time because `fs.realpath` turns `symlink/../file` into `file`
// before following the symlink. The end of the path is allowed to not exist.
const resolveLinkTarget = (linkname, base) => {
	const isAbsolute = path.isAbsolute(linkname);
	const root = isAbsolute ? path.parse(linkname).root : '';
	const segments = linkname.slice(root.length).split(process.platform === 'win32' ? /[\\/]/ : '/');
	let missing = false;

	return segments.filter(x => x !== '' && x !== '.').reduce((promise, segment) => promise.then(current => {
		if (segment === '..') {
			if (missing) {
				throw new Error('Unable to resolve link target: ' + linkname);
			}

			return path.dirname(current);
		}

		const next = path.join(current, segment);

		return missing ? next : fsP.realpath(next).catch(_ => {
			missing = true;
			return next;
		});
	}), Promise.resolve(isAbsolute ? path.resolve(root) : base));
};

const safeLinkTarget = (linkname, base, realOutputPath) => {
	return resolveLinkTarget(linkname, base)
		.catch(_ => null)
		.then(target => {
			if (target === null || !isInside(target, realOutputPath)) {
				throw new Error('Refusing to create a link pointing outside the output directory: ' + linkname);
			}

			return target;
		});
};

const series = (items, fn) => items.reduce((promise, x) => promise.then(() => fn(x)), Promise.resolve());

const createSymlinks = (files, prepare) => {
	const created = [];

	const create = x => prepare(x).then(entry => {
		return safeLinkTarget(x.linkname, entry.dir, entry.realOutputPath)
			.then(() => fsP.symlink(x.linkname, entry.dest))
			.then(() => created.push(Object.assign({linkname: x.linkname}, entry)));
	});

	// A symlink can change where the ones created before it point to, so check
	// them all again when they exist, even if creating one of them failed
	const verify = () => {
		let failure;

		return series(created, x => safeLinkTarget(x.linkname, x.dir, x.realOutputPath).catch(error => {
			failure = failure || error;
			return fsP.unlink(x.dest);
		})).then(() => {
			if (failure) {
				throw failure;
			}
		});
	};

	return series(files, create).then(verify, error => verify().then(() => {
		throw error;
	}));
};

const createHardLinks = (files, prepare) => series(files, x => prepare(x).then(entry => {
	// Hard links are relative to the root of the archive. Symlinks are created as
	// hard links on Windows, and those are relative to their own directory.
	const base = x.type === 'link' ? entry.realOutputPath : entry.dir;

	// The target has to exist, a hard link to a dangling symlink would be a copy of
	// that symlink, and could point outside the output directory from its new location
	return safeLinkTarget(x.linkname, base, entry.realOutputPath)
		.then(target => fsP.realpath(target))
		.then(target => fsP.link(target, entry.dest));
}));

const extractFile = (input, output, opts) => runPlugins(input, opts).then(files => {
	if (opts.strip > 0) {
		files = files
			.map(x => {
				x.path = stripDirs(x.path, opts.strip);
				return x;
			})
			.filter(x => x.path !== '.');
	}

	if (typeof opts.filter === 'function') {
		files = files.filter(opts.filter);
	}

	if (typeof opts.map === 'function') {
		files = files.map(opts.map);
	}

	if (!output) {
		return files;
	}

	// Makes sure that the parent directory exists and is inside the output directory
	const prepare = x => {
		const dest = path.join(output, x.path);

		return makeDir(output)
			.then(outputPath => fsP.realpath(outputPath))
			.then(realOutputPath => {
				return safeMakeDir(path.dirname(dest), realOutputPath)
					.then(dir => {
						if (!isInside(dir, realOutputPath)) {
							throw (new Error('Refusing to write outside output directory: ' + dir));
						}

						return {dest, dir, realOutputPath};
					});
			});
	};

	const writeEntry = x => {
		const dest = path.join(output, x.path);
		const mode = x.mode & ~process.umask();
		const now = new Date();

		if (x.type === 'directory') {
			return makeDir(output)
				.then(outputPath => fsP.realpath(outputPath))
				.then(realOutputPath => safeMakeDir(dest, realOutputPath))
				.then(() => fsP.utimes(dest, now, x.mtime));
		}

		return prepare(x)
			.then(entry => preventWritingThroughSymlink(dest, entry.realOutputPath))
			.then(() => fsP.writeFile(dest, x.data, {mode}))
			.then(() => x.type === 'file' && fsP.utimes(dest, now, x.mtime));
	};

	const isSymlink = x => x.type === 'symlink' && process.platform !== 'win32';
	const isHardLink = x => x.type === 'link' || (x.type === 'symlink' && process.platform === 'win32');

	// Links are created last so that nothing in the archive is written through them
	return Promise.all(files.filter(x => !isSymlink(x) && !isHardLink(x)).map(writeEntry))
		.then(() => createSymlinks(files.filter(isSymlink), prepare))
		.then(() => createHardLinks(files.filter(isHardLink), prepare))
		.then(() => files);
});

module.exports = (input, output, opts) => {
	if (typeof input !== 'string' && !Buffer.isBuffer(input)) {
		return Promise.reject(new TypeError('Input file required'));
	}

	if (typeof output === 'object') {
		opts = output;
		output = null;
	}

	opts = Object.assign({plugins: [
		decompressTar(),
		decompressTarbz2(),
		decompressTargz(),
		decompressUnzip()
	]}, opts);

	const read = typeof input === 'string' ? fsP.readFile(input) : Promise.resolve(input);

	return read.then(buf => extractFile(buf, output, opts));
};
