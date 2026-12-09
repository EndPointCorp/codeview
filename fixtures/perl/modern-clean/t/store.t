use v5.36;
use Test::More;

use FindBin qw($Bin);
use lib "$Bin/../lib";
use Notes::Store;

my $store = Notes::Store->new(dsn => 'dbi:SQLite:dbname=:memory:');
is $store->dsn, 'dbi:SQLite:dbname=:memory:', 'dsn accessor';
$store->dbh->do($_) for split /;\s*/, <<~'SQL';
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT);
    CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, updated_at TEXT)
    SQL

my $id = $store->add_note(1, 'First', 'Hello');
ok $id, 'add_note returns an id';
is $store->note(1, $id)->{title}, 'First', 'note() finds a note for its owner';
ok !defined $store->note(2, $id), 'note() hides a note from other users';

is $store->replace_notes(1, { title => 'A', body => 'a' }, { title => 'B', body => 'b' }), 2,
    'replace_notes stores every note';
is scalar @{ $store->notes_for(1) }, 2, 'notes_for returns the replaced notes';

ok !$store->check_login('nobody@example.com', 'secret'), 'unknown user cannot log in';
ok !$store->check_login(undef, 'secret'), 'missing email cannot log in';

done_testing;
