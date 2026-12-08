package Notes::Store;
use v5.36;

use Carp qw(croak);
use DBI;
use DBD::SQLite::Constants qw(:dbd_sqlite_string_mode);
use Crypt::Argon2 qw(argon2id_verify);

sub new ($class, %args) {
    croak 'dsn is required' unless defined $args{dsn};
    my $dbh = DBI->connect($args{dsn}, $args{user}, $args{password}, {
        RaiseError => 1,
        PrintError => 0,
        AutoCommit => 1,
        sqlite_string_mode => DBD_SQLITE_STRING_MODE_UNICODE_STRICT,
    });
    return bless { dbh => $dbh, dsn => $args{dsn} }, $class;
}

# Read-only accessors.
for my $name (qw(dbh dsn)) {
    no strict 'refs';
    *{__PACKAGE__ . "::$name"} = sub ($self) { $self->{$name} };
}

# Returns the user's id and email if the password matches, nothing otherwise.
sub check_login ($self, $email, $password) {
    return unless defined $email && defined $password;
    my $user = $self->dbh->selectrow_hashref(<<~'SQL', undef, $email);
        SELECT id, email, password_hash
          FROM users
         WHERE email = ?
        SQL
    return unless $user;
    return unless argon2id_verify($user->{password_hash}, $password);
    return { id => $user->{id}, email => $user->{email} };
}

sub notes_for ($self, $user_id) {
    return $self->dbh->selectall_arrayref(<<~'SQL', { Slice => {} }, $user_id);
        SELECT id, title, body
          FROM notes
         WHERE user_id = ?
         ORDER BY updated_at DESC
        SQL
}

sub note ($self, $user_id, $note_id) {
    return $self->dbh->selectrow_hashref(
        'SELECT id, title, body FROM notes WHERE id = ? AND user_id = ?',
        undef, $note_id, $user_id,
    );
}

sub add_note ($self, $user_id, $title, $body) {
    my $sth = $self->dbh->prepare(
        'INSERT INTO notes (user_id, title, body, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)'
    );
    $sth->execute($user_id, $title, $body);
    return $self->dbh->last_insert_id(undef, undef, 'notes', 'id');
}

# Replace all of a user's notes in one transaction. Returns how many were stored.
sub replace_notes ($self, $user_id, @notes) {
    my $dbh = $self->dbh;
    $dbh->begin_work;
    eval {
        $dbh->do('DELETE FROM notes WHERE user_id = ?', undef, $user_id);
        $self->add_note($user_id, $_->{title}, $_->{body}) for @notes;
        $dbh->commit;
        1;
    } or do {
        my $error = $@ || 'unknown error';
        eval { $dbh->rollback };
        croak "replace_notes failed: $error";
    };
    return scalar @notes;
}

1;
