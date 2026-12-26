import fs from 'fs';
import path from 'path';
import isJpg from 'is-jpg';
import pathExists from 'path-exists';
import pify from 'pify';
import rimraf from 'rimraf';
import test from 'ava';
import m from '.';

const fsP = pify(fs);
const rimrafP = pify(rimraf);

test.serial.afterEach('ensure decompressed files and directories are cleaned up', async () => {
	await rimrafP(path.join(__dirname, 'directory'));
	await rimrafP(path.join(__dirname, 'dist'));
	await rimrafP(path.join(__dirname, 'example.txt'));
	await rimrafP(path.join(__dirname, 'file.txt'));
	await rimrafP(path.join(__dirname, 'edge_case_dots'));
	await rimrafP(path.join(__dirname, 'symlink'));
	await rimrafP(path.join(__dirname, 'test.jpg'));
});

test('extract file', async t => {
	const tarFiles = await m(path.join(__dirname, 'fixtures', 'file.tar'));
	const tarbzFiles = await m(path.join(__dirname, 'fixtures', 'file.tar.bz2'));
	const targzFiles = await m(path.join(__dirname, 'fixtures', 'file.tar.gz'));
	const zipFiles = await m(path.join(__dirname, 'fixtures', 'file.zip'));

	t.is(tarFiles[0].path, 'test.jpg');
	t.true(isJpg(tarFiles[0].data));
	t.is(tarbzFiles[0].path, 'test.jpg');
	t.true(isJpg(tarbzFiles[0].data));
	t.is(targzFiles[0].path, 'test.jpg');
	t.true(isJpg(targzFiles[0].data));
	t.is(zipFiles[0].path, 'test.jpg');
	t.true(isJpg(zipFiles[0].data));
});

test('extract file using buffer', async t => {
	const tarBuf = await fsP.readFile(path.join(__dirname, 'fixtures', 'file.tar'));
	const tarFiles = await m(tarBuf);
	const tarbzBuf = await fsP.readFile(path.join(__dirname, 'fixtures', 'file.tar.bz2'));
	const tarbzFiles = await m(tarbzBuf);
	const targzBuf = await fsP.readFile(path.join(__dirname, 'fixtures', 'file.tar.gz'));
	const targzFiles = await m(targzBuf);
	const zipBuf = await fsP.readFile(path.join(__dirname, 'fixtures', 'file.zip'));
	const zipFiles = await m(zipBuf);

	t.is(tarFiles[0].path, 'test.jpg');
	t.is(tarbzFiles[0].path, 'test.jpg');
	t.is(targzFiles[0].path, 'test.jpg');
	t.is(zipFiles[0].path, 'test.jpg');
});

test.serial('extract file to directory', async t => {
	const files = await m(path.join(__dirname, 'fixtures', 'file.tar'), __dirname);

	t.is(files[0].path, 'test.jpg');
	t.true(isJpg(files[0].data));
	t.true(await pathExists(path.join(__dirname, 'test.jpg')));
});

test.serial('extract symlink', async t => {
	await m(path.join(__dirname, 'fixtures', 'symlink.tar'), __dirname, {strip: 1});
	t.is(await fsP.realpath(path.join(__dirname, 'symlink')), path.join(__dirname, 'file.txt'));
});

test.serial('extract directory', async t => {
	await m(path.join(__dirname, 'fixtures', 'directory.tar'), __dirname);
	t.true(await pathExists(path.join(__dirname, 'directory')));
});

test('strip option', async t => {
	const zipFiles = await m(path.join(__dirname, 'fixtures', 'strip.zip'), {strip: 1});
	const tarFiles = await m(path.join(__dirname, 'fixtures', 'strip.tar'), {strip: 1});

	t.is(zipFiles[0].path, 'test-strip.jpg');
	t.true(isJpg(zipFiles[0].data));
	t.is(tarFiles[0].path, 'test-strip.jpg');
	t.true(isJpg(tarFiles[0].data));
});

test('filter option', async t => {
	const files = await m(path.join(__dirname, 'fixtures', 'file.tar'), {
		filter: x => x.path !== 'test.jpg'
	});

	t.is(files.length, 0);
});

test('map option', async t => {
	const files = await m(path.join(__dirname, 'fixtures', 'file.tar'), {
		map: x => {
			x.path = `unicorn-${x.path}`;
			return x;
		}
	});

	t.is(files[0].path, 'unicorn-test.jpg');
});

test.serial('set mtime', async t => {
	const files = await m(path.join(__dirname, 'fixtures', 'file.tar'), __dirname);
	const stat = await fsP.stat(path.join(__dirname, 'test.jpg'));
	t.deepEqual(files[0].mtime, stat.mtime);
});

test('return emptpy array if no plugins are set', async t => {
	const files = await m(path.join(__dirname, 'fixtures', 'file.tar'), {plugins: []});
	t.is(files.length, 0);
});

test.serial('throw when a location outside the root is given', async t => {
	await t.throwsAsync(async () => {
		await m(path.join(__dirname, 'fixtures', 'slipping.tar.gz'), 'dist');
	}, {message: /Refusing/});
});

test.serial('throw when a location outside the root including symlinks is given', async t => {
	await t.throwsAsync(async () => {
		await m(path.join(__dirname, 'fixtures', 'slip.zip'), 'dist');
	}, {message: /Refusing/});
});

test.serial('throw when a top-level symlink outside the root is given', async t => {
	await t.throwsAsync(async () => {
		await m(path.join(__dirname, 'fixtures', 'slip2.zip'), 'dist');
	}, {message: /Refusing/});
});

test.serial('throw when a directory outside the root including symlinks is given', async t => {
	await t.throwsAsync(async () => {
		await m(path.join(__dirname, 'fixtures', 'slipping_directory.tar.gz'), 'dist');
	}, {message: /Refusing/});
});

test.serial('allows filenames and directories to be written with dots in their names', async t => {
	const files = await m(path.join(__dirname, 'fixtures', 'edge_case_dots.tar.gz'), __dirname);
	t.is(files.length, 6);
	t.deepEqual(files.map(f => f.path).sort(), [
		'edge_case_dots/',
		'edge_case_dots/internal_dots..txt',
		'edge_case_dots/sample../',
		'edge_case_dots/ending_dots..',
		'edge_case_dots/x',
		'edge_case_dots/sample../test.txt'
	].sort());
});

test.serial('allows top-level file', async t => {
	const files = await m(path.join(__dirname, 'fixtures', 'top_level_example.tar.gz'), 'dist');
	t.is(files.length, 1);
	t.is(files[0].path, 'example.txt');
});

test.serial('throw when chained symlinks to /tmp/dist allow escape outside root directory', async t => {
	await t.throwsAsync(async () => {
		await m(path.join(__dirname, 'fixtures', 'slip3.zip'), '/tmp/dist');
	}, {message: /Refusing/});
});

// The plugins only parse the archive, so entries can be passed in directly
const extract = (entries, output) => m(Buffer.alloc(0), output, {
	plugins: [() => Promise.resolve(entries.map(x => Object.assign({
		data: Buffer.from('new'),
		mode: 0o644,
		mtime: new Date(),
		type: 'file'
	}, x)))]
});

const setup = async () => {
	const root = path.join(__dirname, 'dist');
	const output = path.join(root, 'output');

	await fsP.mkdir(root);
	await fsP.mkdir(output);
	await fsP.mkdir(path.join(root, 'output-sibling'));
	await fsP.writeFile(path.join(root, 'outside.txt'), 'original');

	return {root, output, outside: path.join(root, 'outside.txt')};
};

const testPosix = process.platform === 'win32' ? test.skip : test.serial;

test.serial('throw when a hard link points outside the root', async t => {
	const {output, outside} = await setup();

	for (const linkname of [outside, '../outside.txt', path.relative(process.cwd(), outside)]) {
		await t.throwsAsync(extract([{path: 'link', type: 'link', linkname}], output)); // eslint-disable-line no-await-in-loop
		t.false(await pathExists(path.join(output, 'link'))); // eslint-disable-line no-await-in-loop
	}

	await t.throwsAsync(extract([{path: 'link', type: 'link', linkname: outside}], output), {message: /Refusing/});
});

test.serial('throw when a symlink points outside the root', async t => {
	const {output, outside} = await setup();

	for (const linkname of [outside, '../outside.txt', '../output-sibling', '../missing']) {
		await t.throwsAsync(extract([{path: 'link', type: 'symlink', linkname}], output), {message: /Refusing/}); // eslint-disable-line no-await-in-loop
		t.deepEqual(await fsP.readdir(output), []); // eslint-disable-line no-await-in-loop
	}
});

test.serial('do not write through a link with the same path as a file', async t => {
	const {output, outside} = await setup();

	for (const type of ['link', 'symlink']) {
		await t.throwsAsync(extract([{path: 'file', type, linkname: outside}, {path: 'file'}], output)); // eslint-disable-line no-await-in-loop
		t.is(await fsP.readFile(outside, 'utf8'), 'original'); // eslint-disable-line no-await-in-loop
	}
});

testPosix('do not write to a sibling directory with the same prefix', async t => {
	const {root, output} = await setup();
	await fsP.symlink('../output-sibling', path.join(output, 'link'));

	await t.throwsAsync(extract([{path: 'link/file'}], output), {message: /Refusing/});
	t.deepEqual(await fsP.readdir(path.join(root, 'output-sibling')), []);
});

testPosix('throw when chained symlinks point outside the root', async t => {
	const {output} = await setup();

	await t.throwsAsync(extract([
		{path: 'a/b', type: 'directory'},
		{path: 'a/b/up', type: 'symlink', linkname: '../..'},
		{path: 'link', type: 'symlink', linkname: 'a/b/up/../outside.txt'}
	], output), {message: /Refusing/});
	t.false(await pathExists(path.join(output, 'link')));
});

testPosix('throw when a later symlink makes an earlier one point outside the root', async t => {
	const {output} = await setup();

	await t.throwsAsync(extract([
		{path: 'a', type: 'directory'},
		{path: 'link', type: 'symlink', linkname: 'a/b/../outside.txt'},
		{path: 'a/b', type: 'symlink', linkname: '..'}
	], output), {message: /Refusing/});
	await t.throwsAsync(fsP.readlink(path.join(output, 'link')));
});

testPosix('hard link to a symlink links the file it points to', async t => {
	const {output} = await setup();

	await extract([
		{path: 'a/file'},
		{path: 'a/symlink', type: 'symlink', linkname: 'file'},
		{path: 'link', type: 'link', linkname: 'a/symlink'}
	], output);
	t.is(await fsP.readFile(path.join(output, 'link'), 'utf8'), 'new');
	t.false((await fsP.lstat(path.join(output, 'link'))).isSymbolicLink());
});

testPosix('do not hard link to a dangling symlink', async t => {
	const {output} = await setup();

	await t.throwsAsync(extract([
		{path: 'a/symlink', type: 'symlink', linkname: '../missing'},
		{path: 'link', type: 'link', linkname: 'a/symlink'}
	], output));
	await t.throwsAsync(fsP.readlink(path.join(output, 'link')));
});

testPosix('allow dangling and chained symlinks inside the root', async t => {
	const {output} = await setup();

	await extract([
		{path: 'a/first', type: 'symlink', linkname: '../b/second'},
		{path: 'b/second', type: 'symlink', linkname: '../file'},
		{path: 'b/dangling', type: 'symlink', linkname: '../missing/file'},
		{path: 'file'}
	], output);
	t.is(await fsP.readFile(path.join(output, 'a/first'), 'utf8'), 'new');
	t.is(await fsP.readlink(path.join(output, 'b/dangling')), '../missing/file');
});

test.serial('extract hard links relative to the root of the archive', async t => {
	const {output} = await setup();

	await extract([
		{path: 'a/link', type: 'link', linkname: 'a/file'},
		{path: 'a/file'}
	], output);
	t.is(await fsP.readFile(path.join(output, 'a/link'), 'utf8'), 'new');
	t.is((await fsP.stat(path.join(output, 'a/file'))).nlink, 2);
});
