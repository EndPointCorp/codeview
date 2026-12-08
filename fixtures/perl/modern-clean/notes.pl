#!/usr/bin/env perl
use v5.36;
use Mojolicious::Lite -signatures;

use FindBin qw($Bin);
use lib "$Bin/lib";
use Notes::Store;

my $secrets = $ENV{NOTES_SECRETS} // die "NOTES_SECRETS is not set\n";
app->secrets([split /,/, $secrets]);

my $store = Notes::Store->new(
    dsn => $ENV{NOTES_DSN} // "dbi:SQLite:dbname=$Bin/notes.db",
);
helper store => sub ($c) { $store };

post '/login' => sub ($c) {
    my $user = $c->store->check_login($c->param('email'), $c->param('password'));
    return $c->render(text => 'Invalid email or password', status => 403) unless $user;
    $c->session(user_id => $user->{id});
    $c->redirect_to('/notes');
};

# Everything below requires a logged-in user.
under sub ($c) {
    return 1 if $c->session('user_id');
    $c->render(text => 'Login required', status => 401);
    return undef;
};

get '/notes' => sub ($c) {
    my $term  = $c->param('q') // '';
    my $notes = $c->store->notes_for($c->session('user_id'));
    if (length $term) {
        my $match = qr/\Q$term\E/i;
        $notes = [ grep { $_->{title} =~ $match || $_->{body} =~ $match } @$notes ];
    }
    $c->render(template => 'notes', notes => $notes, term => $term);
};

get '/notes/:id' => [id => qr/\d+/] => sub ($c) {
    my $note = $c->store->note($c->session('user_id'), $c->param('id'));
    return $c->reply->not_found unless $note;
    $c->render(template => 'note', note => $note);
};

app->start;

__DATA__

@@ notes.html.ep
% layout 'default';
<h1>Notes matching "<%= $term %>"</h1>
<ul>
% for my $note (@$notes) {
  <li><a href="<%= url_for("/notes/$note->{id}") %>"><%= $note->{title} %></a></li>
% }
</ul>

@@ note.html.ep
% layout 'default';
<h1><%= $note->{title} %></h1>
<div class="body"><%= $note->{body} %></div>

@@ layouts/default.html.ep
<!DOCTYPE html>
<html>
  <head><title>Notes</title></head>
  <body><%= content %></body>
</html>
