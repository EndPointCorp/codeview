package Notes::Export;
use v5.36;
use autodie qw(:all);

use File::Temp qw(tempfile);
use JSON::PP ();

# Prefer the XS encoder when it is installed.
my $JSON_CLASS = eval { require Cpanel::JSON::XS; 1 } ? 'Cpanel::JSON::XS' : 'JSON::PP';

# Write the notes as gzipped JSON into $dir and return the file's path.
sub export_notes ($notes, $dir) {
    my $json = $JSON_CLASS->new->utf8->canonical->pretty;
    my ($fh, $path) = tempfile(DIR => $dir, SUFFIX => '.json');
    print {$fh} $json->encode($notes);
    close $fh;
    system 'gzip', '--force', '--', $path;
    return "$path.gz";
}

1;
