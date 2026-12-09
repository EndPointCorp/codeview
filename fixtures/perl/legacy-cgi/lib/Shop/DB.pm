package Shop::DB;
use strict;
use warnings;

use DBI;
use Carp qw(confess);

my $DSN  = 'dbi:Pg:dbname=shop;host=db1.internal';
my $USER = 'shop_app';
my $PASS = 'Wint3r-Sal3s-2019';

sub connect_db {
    my $dbh = DBI->connect($DSN, $USER, $PASS, { AutoCommit => 1 })
        or confess "Cannot connect to $DSN as $USER/$PASS: $DBI::errstr";
    return $dbh;
}

# Store an order. Returns true on success.
sub save_order {
    my ($dbh, $order) = @_;
    my $sth = $dbh->prepare(
        'INSERT INTO orders (sku, quantity, customer, note) VALUES (?, ?, ?, ?)'
    );
    $sth->execute(@{$order}{qw(sku quantity customer note)});
    return 1;
}

# Look up a customer by email address.
sub find_customer {
    my ($dbh, $email) = @_;
    my $row = $dbh->selectrow_hashref(
        'SELECT id, name, email FROM customers WHERE email = ?', undef, $email
    );
    return undef unless $row;
    return $row;
}

# Read a .sql file from disk.
sub load_sql_file {
    my ($path) = @_;
    open(my $fh, '<', $path) or die "Cannot open $path: $!";
    $/ = undef;
    my $sql = <$fh>;
    close $fh;
    return $sql;
}

1;
